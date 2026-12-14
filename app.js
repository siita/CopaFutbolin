const STORAGE_KEY = "futbolin_cup_tournaments_v1";
let bsModalInstance = null;

// --- Persistencia local ---
function loadTournaments() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function saveTournaments(list) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

// --- Motor del torneo ---
const TournamentEngine = {
  validGroupCounts(teamCount) {
    if (teamCount < 4) return [1];
    const maxGroups = Math.min(8, Math.floor(teamCount / 3));
    return Array.from({ length: maxGroups }, (_, i) => i + 1);
  },

  groupSizes(teamCount, groupCount) {
    const safeGroups = Math.max(1, Math.min(groupCount, Math.max(1, Math.floor(teamCount / 3))));
    const base = Math.floor(teamCount / safeGroups);
    const extra = teamCount % safeGroups;
    return Array.from({ length: safeGroups }, (_, idx) => base + (idx < extra ? 1 : 0));
  },

  describeGroupSplit(teamCount, groupCount) {
    const sizes = this.groupSizes(teamCount, groupCount);
    return groupCount === 1
      ? `Grupo único (${teamCount})`
      : `${groupCount} grupos (${sizes.join(" + ")})`;
  },

  // Opciones válidas de tamaño del cuadro eliminatorio (2 = Final, 4 = Semifinales, 8 = Cuartos)
  validKnockoutSizes(teamCount, groupCount) {
    const sizes = this.groupSizes(teamCount, groupCount);
    const minGroupSize = Math.min(...sizes);
    const options = [];
    for (const koSize of [2, 4, 8]) {
      if (koSize > teamCount) continue;
      // Garantiza que cada grupo tenga suficientes parejas para aportar clasificados
      if (koSize < groupCount) continue;
      const minNeededPerGroup = Math.ceil(koSize / groupCount);
      if (minGroupSize >= minNeededPerGroup) {
        options.push(koSize);
      }
    }
    return options.length ? options : [2];
  },

  defaultKnockoutSize(teamCount, groupCount) {
    const valid = this.validKnockoutSizes(teamCount, groupCount);
    // Preferir que no pasen todos los equipos si hay una ronda más exigente disponible
    const nonAll = valid.filter((s) => s < teamCount);
    const pool = nonAll.length ? nonAll : valid;
    if (groupCount >= 4 && pool.includes(8)) return 8;
    if (groupCount === 2 && pool.includes(4)) return 4;
    if (groupCount === 1 && pool.includes(4)) return 4;
    return pool[pool.length - 1];
  },

  describeKnockoutChoice(teamCount, groupCount, koSize) {
    const roundLabel =
      koSize === 8 ? "Cuartos (8)" : koSize === 4 ? "Semifinales (4)" : "Final directa (2)";

    if (groupCount === 1) {
      return `${roundLabel} · Pasan los ${koSize} primeros`;
    }
    if (koSize === groupCount) {
      return `${roundLabel} · Pasa el 1.º de cada grupo`;
    }
    if (koSize % groupCount === 0) {
      const perGroup = koSize / groupCount;
      return `${roundLabel} · Pasan los ${perGroup} primeros por grupo`;
    }
    const base = Math.floor(koSize / groupCount);
    const extra = koSize % groupCount;
    const rankName = base === 1 ? "segundos" : "terceros";
    return `${roundLabel} · ${base} por grupo + ${extra} mejores ${rankName}`;
  },

  getQualificationRules(teamCount, groupCount, requestedKoSize = null) {
    const valid = this.validKnockoutSizes(teamCount, groupCount);
    const koSize =
      requestedKoSize && valid.includes(requestedKoSize)
        ? requestedKoSize
        : this.defaultKnockoutSize(teamCount, groupCount);

    const directPerGroup = Math.floor(koSize / groupCount);
    const extraWildcards = koSize % groupCount;
    return { koSize, directPerGroup, extraWildcards };
  },

  assignGroups(teamNames, requestedGroups = null) {
    const valid = this.validGroupCounts(teamNames.length);
    let defaultGroups = 4;
    if (teamNames.length <= 5) defaultGroups = 1;
    else if (teamNames.length <= 11) defaultGroups = 2;
    else if (teamNames.length <= 17) defaultGroups = 4;
    if (!valid.includes(defaultGroups)) defaultGroups = valid[valid.length - 1];

    const groupCount = requestedGroups && valid.includes(requestedGroups) ? requestedGroups : defaultGroups;
    const shuffled = [...teamNames].sort(() => Math.random() - 0.5);
    const sizes = this.groupSizes(shuffled.length, groupCount);

    const result = [];
    let cursor = 0;
    for (const size of sizes) {
      result.push(shuffled.slice(cursor, cursor + size));
      cursor += size;
    }
    return result;
  },

  buildRoundRobinRounds(teams) {
    if (teams.length < 2) return [];
    const list = [...teams];
    if (list.length % 2 !== 0) list.push(null);
    const n = list.length;
    const rounds = [];
    const rotating = list.slice(1);

    for (let r = 0; r < n - 1; r++) {
      const current = [list[0], ...rotating];
      const pairings = [];
      for (let i = 0; i < n / 2; i++) {
        const a = current[i];
        const b = current[n - 1 - i];
        if (a && b) {
          pairings.push(r % 2 === 0 ? [a, b] : [b, a]);
        }
      }
      rounds.push(pairings);
      rotating.unshift(rotating.pop());
    }
    return rounds;
  },

  generateGroupMatches(groupedTeams) {
    const roundsPerGroup = groupedTeams.map((g) => this.buildRoundRobinRounds(g));
    const maxRounds = Math.max(0, ...roundsPerGroup.map((r) => r.length));
    const result = [];
    let order = 0;
    let nextId = 1;

    for (let r = 0; r < maxRounds; r++) {
      for (let g = 0; g < groupedTeams.length; g++) {
        const pairings = roundsPerGroup[g][r] || [];
        for (const [teamA, teamB] of pairings) {
          result.push({
            id: nextId++,
            phase: "GROUP",
            groupIndex: g,
            round: r + 1,
            matchOrder: order++,
            teamAId: teamA.id,
            teamBId: teamB.id,
            scoreA: 0,
            scoreB: 0,
            gameScores: "",
            isFinished: false,
          });
        }
      }
    }
    return result;
  },

  parseGameScores(serialized) {
    if (!serialized || !serialized.trim()) return [];
    return serialized
      .split(",")
      .map((tok) => {
        const [a, b] = tok.trim().split("-").map((x) => parseInt(x, 10));
        return Number.isInteger(a) && Number.isInteger(b) ? [a, b] : null;
      })
      .filter(Boolean);
  },

  formatGameScores(games) {
    return games.map(([a, b]) => `${a}-${b}`).join(", ");
  },

  compareStandingRows(a, b) {
    if (b.points !== a.points) return b.points - a.points;
    const gdA = a.gamesFor - a.gamesAgainst;
    const gdB = b.gamesFor - b.gamesAgainst;
    if (gdB !== gdA) return gdB - gdA;
    const goalDiffA = a.goalsFor - a.goalsAgainst;
    const goalDiffB = b.goalsFor - b.goalsAgainst;
    if (goalDiffB !== goalDiffA) return goalDiffB - goalDiffA;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    return a.team.id - b.team.id;
  },

  calculateStandings(teams, matches) {
    const stats = new Map(
      teams.map((t) => [
        t.id,
        {
          team: t,
          played: 0,
          won: 0,
          lost: 0,
          gamesFor: 0,
          gamesAgainst: 0,
          goalsFor: 0,
          goalsAgainst: 0,
          points: 0,
        },
      ])
    );

    for (const m of matches) {
      if (!m.isFinished || m.teamAId == null || m.teamBId == null) continue;
      const rowA = stats.get(m.teamAId);
      const rowB = stats.get(m.teamBId);
      if (!rowA || !rowB) continue;

      const parsed = this.parseGameScores(m.gameScores);
      const goalsA = parsed.reduce((acc, [g]) => acc + g, 0);
      const goalsB = parsed.reduce((acc, [, g]) => acc + g, 0);
      const aWon = m.scoreA > m.scoreB;

      rowA.played += 1;
      rowA.won += aWon ? 1 : 0;
      rowA.lost += aWon ? 0 : 1;
      rowA.gamesFor += m.scoreA;
      rowA.gamesAgainst += m.scoreB;
      rowA.goalsFor += goalsA;
      rowA.goalsAgainst += goalsB;
      rowA.points += aWon ? 2 : 0;

      rowB.played += 1;
      rowB.won += aWon ? 0 : 1;
      rowB.lost += aWon ? 1 : 0;
      rowB.gamesFor += m.scoreB;
      rowB.gamesAgainst += m.scoreA;
      rowB.goalsFor += goalsB;
      rowB.goalsAgainst += goalsA;
      rowB.points += aWon ? 0 : 2;
    }

    return Array.from(stats.values()).sort((a, b) => this.compareStandingRows(a, b));
  },

  generateKnockoutBracket(groupStandings, startId = 1000, requestedKoSize = null) {
    const totalTeams = groupStandings.reduce((acc, g) => acc + g.length, 0);
    const numGroups = groupStandings.length;
    const { koSize, directPerGroup, extraWildcards } = this.getQualificationRules(
      totalTeams,
      numGroups,
      requestedKoSize
    );

    let seeded = [];

    if (numGroups === 1) {
      const top = groupStandings[0].slice(0, koSize).map((r) => r.team);
      if (koSize === 8) {
        seeded = [top[0], top[7], top[3], top[4], top[1], top[6], top[2], top[5]];
      } else if (koSize === 4) {
        seeded = [top[0], top[3], top[1], top[2]];
      } else {
        seeded = [top[0], top[1]];
      }
    } else if (numGroups === 2 && koSize === 8) {
      const gA = groupStandings[0].slice(0, 4).map((r) => r.team);
      const gB = groupStandings[1].slice(0, 4).map((r) => r.team);
      seeded = [gA[0], gB[3], gB[1], gA[2], gB[0], gA[3], gA[1], gB[2]];
    } else if (numGroups === 2 && koSize === 4) {
      const gA = groupStandings[0].slice(0, 2).map((r) => r.team);
      const gB = groupStandings[1].slice(0, 2).map((r) => r.team);
      seeded = [gA[0], gB[1], gB[0], gA[1]];
    } else if (numGroups === 2 && koSize === 2) {
      seeded = [groupStandings[0][0]?.team, groupStandings[1][0]?.team];
    } else if (extraWildcards > 0) {
      const direct = groupStandings.flatMap((g) => g.slice(0, directPerGroup));
      const wildcards = groupStandings
        .map((g) => g[directPerGroup])
        .filter(Boolean)
        .sort((a, b) => this.compareStandingRows(a, b))
        .slice(0, extraWildcards);
      const all = [...direct, ...wildcards].map((r) => r.team);
      if (koSize === 8) {
        seeded = [all[0], all[7], all[3], all[4], all[1], all[6], all[2], all[5]];
      } else if (koSize === 4) {
        seeded = [all[0], all[3], all[1], all[2]];
      } else {
        seeded = all.slice(0, koSize);
      }
    } else if (directPerGroup === 1) {
      const firsts = groupStandings.map((g) => g[0]?.team).filter(Boolean);
      if (koSize === 8) {
        seeded = [
          firsts[0], firsts[7],
          firsts[3], firsts[4],
          firsts[1], firsts[6],
          firsts[2], firsts[5],
        ];
      } else if (koSize === 4) {
        seeded = [firsts[0], firsts[3], firsts[1], firsts[2]];
      } else {
        seeded = [firsts[0], firsts[1]];
      }
    } else {
      const firsts = groupStandings.map((g) => g[0]?.team).filter(Boolean);
      const seconds = groupStandings.map((g) => g[1]?.team).filter(Boolean).reverse();
      for (let i = 0; i < Math.min(firsts.length, seconds.length); i++) {
        seeded.push(firsts[i], seconds[i]);
      }
    }

    const finalSeeds = seeded.filter(Boolean).slice(0, koSize);
    const bracketSize = finalSeeds.length >= 8 ? 8 : finalSeeds.length >= 4 ? 4 : 2;
    const matches = [];
    let nextId = startId;

    const firstRound = bracketSize / 2;
    for (let i = 0; i < firstRound; i++) {
      matches.push({
        id: nextId++,
        phase: "KNOCKOUT",
        round: firstRound,
        matchOrder: i,
        teamAId: finalSeeds[i * 2]?.id ?? null,
        teamBId: finalSeeds[i * 2 + 1]?.id ?? null,
        scoreA: 0,
        scoreB: 0,
        gameScores: "",
        isFinished: false,
      });
    }

    let r = firstRound / 2;
    while (r >= 1) {
      for (let i = 0; i < r; i++) {
        matches.push({
          id: nextId++,
          phase: "KNOCKOUT",
          round: r,
          matchOrder: i,
          teamAId: null,
          teamBId: null,
          scoreA: 0,
          scoreB: 0,
          gameScores: "",
          isFinished: false,
        });
      }
      r = Math.floor(r / 2);
    }

    if (bracketSize >= 4) {
      matches.push({
        id: nextId++,
        phase: "KNOCKOUT",
        round: 1,
        matchOrder: 1,
        teamAId: null,
        teamBId: null,
        scoreA: 0,
        scoreB: 0,
        gameScores: "",
        isFinished: false,
      });
    }
    return matches;
  },

  advanceWinner(allMatches, finishedMatch) {
    const round = finishedMatch.round;
    if (!round || round <= 1 || !finishedMatch.isFinished) return allMatches;

    const winnerId = finishedMatch.scoreA > finishedMatch.scoreB ? finishedMatch.teamAId : finishedMatch.teamBId;
    const loserId = finishedMatch.scoreA > finishedMatch.scoreB ? finishedMatch.teamBId : finishedMatch.teamAId;
    const nextRound = round / 2;
    const targetOrder = Math.floor(finishedMatch.matchOrder / 2);
    const isTopSlot = finishedMatch.matchOrder % 2 === 0;

    return allMatches.map((m) => {
      if (m.phase === "KNOCKOUT" && m.round === nextRound && m.matchOrder === targetOrder) {
        return isTopSlot ? { ...m, teamAId: winnerId } : { ...m, teamBId: winnerId };
      }
      if (round === 2 && m.phase === "KNOCKOUT" && m.round === 1 && m.matchOrder === 1) {
        return isTopSlot ? { ...m, teamAId: loserId } : { ...m, teamBId: loserId };
      }
      return m;
    });
  },
};

// --- Estado global de la UI ---
const state = {
  screen: "home", // home | setup | rules | tournament
  previousScreen: "home",
  tournaments: loadTournaments(),
  activeTournamentId: null,
  activeTab: 0, // 0: En juego, 1: Partidos, 2: Grupos, 3: Eliminatorias
  matchFilter: 0, // 0: Todos, 1: Pendientes, 2: Jugados
  liveMatchId: null,
  collapsedGroups: {},
  setup: {
    name: "Torneo del bar",
    count: 16,
    groupCount: 4,
    knockoutSize: 8,
    names: Array.from({ length: 16 }, (_, i) => `Pareja ${i + 1}`),
    error: null,
  },
};

function persistAndRender() {
  saveTournaments(state.tournaments);
  render();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openRules(fromScreen) {
  state.previousScreen = fromScreen;
  state.screen = "rules";
  render();
}

function getPlayableQueue(t) {
  if (t.status === "GROUPS") {
    return t.matches
      .filter((m) => m.phase === "GROUP" && !m.isFinished && m.teamAId != null && m.teamBId != null)
      .sort((a, b) => a.matchOrder - b.matchOrder || a.id - b.id);
  }
  return t.matches
    .filter((m) => m.phase === "KNOCKOUT" && !m.isFinished && m.teamAId != null && m.teamBId != null)
    .sort((a, b) => {
      if ((b.round || 0) !== (a.round || 0)) return (b.round || 0) - (a.round || 0);
      if (a.round === 1 && b.round === 1) return b.matchOrder - a.matchOrder;
      return a.matchOrder - b.matchOrder;
    });
}

function describeMatchContext(t, m) {
  if (!m) return "";
  if (m.phase === "GROUP") {
    const allGroupMatches = t.matches
      .filter((x) => x.phase === "GROUP")
      .sort((a, b) => a.matchOrder - b.matchOrder || a.id - b.id);
    const seq = allGroupMatches.findIndex((x) => x.id === m.id) + 1;
    const letter = String.fromCharCode(65 + (m.groupIndex || 0));
    return `Grupo ${letter} · Partido ${seq} de ${allGroupMatches.length}`;
  }
  const roundName =
    m.round === 4
      ? "Cuartos de final"
      : m.round === 2
      ? "Semifinal"
      : m.round === 1 && m.matchOrder === 1
      ? "3.er y 4.º puesto"
      : m.round === 1
      ? "Gran Final"
      : `Ronda de ${m.round * 2}`;
  return `Eliminatorias · ${roundName}`;
}

function beadsHtml(count) {
  return `<span class="beads"><i class="${count > 0 ? "on" : ""}"></i><i class="${count > 1 ? "on" : ""}"></i></span>`;
}

// --- Renderizado de pantallas ---
function render() {
  const root = document.getElementById("app");
  if (state.screen === "home") {
    root.innerHTML = renderHome();
    bindHomeEvents();
  } else if (state.screen === "setup") {
    root.innerHTML = renderSetup();
    bindSetupEvents();
  } else if (state.screen === "rules") {
    root.innerHTML = renderRules();
    bindRulesEvents();
  } else if (state.screen === "tournament") {
    root.innerHTML = renderTournament();
    bindTournamentEvents();
  }
}

function renderHome() {
  const statusMap = {
    GROUPS: ["Fase de grupos", "text-bg-success"],
    KNOCKOUT: ["Eliminatorias", "text-bg-danger"],
    FINISHED: ["Finalizado", "text-bg-warning"],
  };

  const listHtml =
    state.tournaments.length === 0
      ? `<div class="col-12">
           <div class="cab p-5 text-center">
             <h3 class="fw-black text-uppercase mb-2" style="font:italic 900 26px var(--exp);">Ningún torneo en marcha</h3>
             <p class="text-secondary mb-4">Monta una liguilla con fase de grupos y cruces directos entre 4 y 24 parejas.</p>
             <button id="btn-empty-new" class="cta-red mx-auto px-4">
               <span><i class="bi bi-plus-lg me-1"></i> Crear primer torneo</span>
             </button>
           </div>
         </div>`
      : state.tournaments
          .map((t) => {
            const [label, badgeClass] = statusMap[t.status] || [t.status, "text-bg-secondary"];
            return `
              <div class="col-12 col-md-6 col-lg-4">
                <div class="tourn-card h-100 d-flex align-items-center justify-content-between gap-2" data-open-id="${t.id}">
                  <div class="min-w-0">
                    <h4 class="text-truncate mb-2">${escapeHtml(t.name)}</h4>
                    <div class="d-flex align-items-center gap-2">
                      <span class="badge ${badgeClass}">${label}</span>
                      <small class="text-secondary fw-bold">${t.teams.length} parejas</small>
                    </div>
                  </div>
                  <button class="btn btn-outline-danger btn-sm border-0" data-delete-id="${t.id}" title="Borrar torneo">
                    <i class="bi bi-trash3 fs-5"></i>
                  </button>
                </div>
              </div>`;
          })
          .join("");

  return `
    <header class="bar-header d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
      <div class="sign">
        <span class="ball"></span>
        <h1>Futbolín Cup</h1>
      </div>
      <div class="d-flex flex-wrap gap-2">
        <button id="btn-home-rules" class="btn-tactile">
          <i class="bi bi-book-half me-1"></i> Normas
        </button>
        <button id="btn-export-all" class="btn-tactile">
          <i class="bi bi-download me-1"></i> Exportar
        </button>
        <button id="btn-import-all" class="btn-tactile">
          <i class="bi bi-upload me-1"></i> Importar
        </button>
        <button id="btn-new-tournament" class="btn-tactile" style="background:var(--chalk-y);">
          <i class="bi bi-plus-lg me-1"></i> Nuevo torneo
        </button>
      </div>
    </header>

    <div class="row g-4">${listHtml}</div>
  `;
}

function bindHomeEvents() {
  const goNew = () => {
    state.setup.error = null;
    state.screen = "setup";
    render();
  };
  document.getElementById("btn-new-tournament").onclick = goNew;
  document.getElementById("btn-home-rules").onclick = () => openRules("home");
  const emptyNew = document.getElementById("btn-empty-new");
  if (emptyNew) emptyNew.onclick = goNew;

  document.querySelectorAll("[data-open-id]").forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest("[data-delete-id]")) return;
      const id = Number(el.dataset.openId);
      const t = state.tournaments.find((x) => x.id === id);
      state.activeTournamentId = id;
      state.liveMatchId = null;
      state.collapsedGroups = {};
      state.activeTab = t && t.status === "FINISHED" ? 3 : 0;
      state.matchFilter = 0;
      state.screen = "tournament";
      render();
    };
  });

  document.querySelectorAll("[data-delete-id]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.deleteId);
      const t = state.tournaments.find((x) => x.id === id);
      if (t && confirm(`¿Borrar «${t.name}» junto con todos sus partidos?`)) {
        state.tournaments = state.tournaments.filter((x) => x.id !== id);
        persistAndRender();
      }
    };
  });

  document.getElementById("btn-export-all").onclick = () => {
    const blob = new Blob([JSON.stringify(state.tournaments, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "futbolin-cup-backup.json";
    a.click();
  };

  document.getElementById("btn-import-all").onclick = () => {
    const input = document.getElementById("import-file-input");
    input.onchange = (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(reader.result);
          if (Array.isArray(imported)) {
            state.tournaments = imported;
            persistAndRender();
          }
        } catch {
          alert("El archivo JSON no es válido.");
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };
}

// --- Pantalla de Normas del Torneo ---
function renderRules() {
  const backLabel = state.previousScreen === "tournament" ? "Volver al torneo" : "Volver al inicio";

  return `
    <header class="bar-header bar-header-sticky d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
      <div id="btn-rules-sign" class="sign" title="${backLabel}">
        <span class="ball"></span>
        <h1>Normas del torneo</h1>
      </div>
      <button id="btn-rules-back" class="btn-tactile">
        <i class="bi bi-arrow-left me-1"></i> ${backLabel}
      </button>
    </header>

    <section class="cab">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <span class="pill-live gold-dot">Reglamento oficial</span>
          <span class="ctx-label">Formato de competición, puntuación y normas de barra</span>
        </div>
        <div class="d-flex gap-2">
          <span class="rounded-circle" style="width:12px;height:12px;background:var(--red);"></span>
          <span class="rounded-circle" style="width:12px;height:12px;background:var(--blue);"></span>
        </div>
      </div>

      <div class="field p-3 p-md-4">
        <div class="row g-4">
          <div class="col-12 col-lg-6">
            <article class="rule-card r">
              <div class="rule-badge"><i class="bi bi-controller"></i> 1. Formato de partido</div>
              <ul class="rule-list">
                <li><strong>Fase de grupos:</strong> todos los encuentros de liguilla se juegan <strong>al mejor de 3 sets</strong> (partidas a <strong>5 goles</strong> sin diferencia de dos).</li>
                <li>Si tras dos sets hay empate a 1-1 en grupos, se disputa el <strong>tercer set de desempate</strong> a 5 goles.</li>
                <li><strong>Eliminatorias:</strong> son a partido directo donde se proclama un <strong>ganador único</strong> que avanza de ronda.</li>
                <li>Las barras <strong>Roja</strong> y <strong>Azul</strong> vienen asignadas en cada partido.</li>
              </ul>
            </article>
          </div>

          <div class="col-12 col-lg-6">
            <article class="rule-card g">
              <div class="rule-badge"><i class="bi bi-table"></i> 2. Liguilla y desempates</div>
              <ul class="rule-list">
                <li><strong>Sorteo inicial:</strong> las parejas inscritas se reparten al azar en los grupos elegidos y se intercalan las jornadas para que nadie juegue dos partidos seguidos.</li>
                <li><strong>Puntuación:</strong> <strong>2 puntos</strong> por partido ganado y <strong>0 puntos</strong> por partido perdido (no existen empates).</li>
                <li>Si dos o más parejas empatan a puntos en su grupo, el orden se decide por:
                  <ol class="mt-1 mb-0 ps-3 fw-semibold">
                    <li>Diferencia de sets ganados y perdidos.</li>
                    <li>Diferencia de goles totales (DG).</li>
                    <li>Mayor número de goles a favor.</li>
                  </ol>
                </li>
              </ul>
            </article>
          </div>

          <div class="col-12 col-lg-6">
            <article class="rule-card b">
              <div class="rule-badge"><i class="bi bi-diagram-3-fill"></i> 3. Clasificación y eliminatorias</div>
              <ul class="rule-list">
                <li><strong>Cuadro configurable:</strong> al crear el torneo se elige si las eliminatorias empiezan en <strong>Final (2 parejas)</strong>, <strong>Semifinales (4)</strong> o <strong>Cuartos (8)</strong>.</li>
                <li>Las plazas disponibles se reparten equitativamente entre los grupos (marcadas en verde en cada tabla) y, si sobra alguna plaza impar, la ocupan los mejores siguientes clasificados.</li>
                <li>Los cruces enfrentan a primeros contra segundos/terceros en lados opuestos del cuadro para evitar repetir duelos del mismo grupo antes de la final.</li>
                <li>Si hay semifinales o cuartos, los perdedores de semifinales disputan el partido por el <strong>3.er y 4.º puesto</strong>.</li>
              </ul>
            </article>
          </div>

          <div class="col-12 col-lg-6">
            <article class="rule-card gold">
              <div class="rule-badge"><i class="bi bi-shield-exclamation"></i> 4. Reglas de barra en el bar</div>
              <ul class="rule-list">
                <li><strong>Prohibido el molinillo:</strong> girar la barra más de 360° antes o después de golpear anula el gol y entrega la bola al rival.</li>
                <li><strong>Saque inicial y tras gol:</strong> la bola se pone en juego desde la media tras avisar al rival («¿Listos?»); no vale marcar directo sin tocar otro muñeco.</li>
                <li><strong>Bola muerta:</strong> si la bola se detiene fuera del alcance de todas las barras, saca desde la media la pareja que encajó el último gol (o la defensa si quedó en el área).</li>
                <li><strong>Bola fuera de la mesa:</strong> si sale despedida tras un rechace, saca desde atrás la defensa del campo donde cayó o el último equipo que la tocó si salió limpia.</li>
              </ul>
            </article>
          </div>
        </div>
      </div>
    </section>
  `;
}

function bindRulesEvents() {
  const goBack = () => {
    state.screen = state.previousScreen || "home";
    render();
  };
  document.getElementById("btn-rules-back").onclick = goBack;
  document.getElementById("btn-rules-sign").onclick = goBack;
}

function renderSetup() {
  const { name, count, names, error } = state.setup;
  const validGroups = TournamentEngine.validGroupCounts(count);
  if (!validGroups.includes(state.setup.groupCount)) {
    state.setup.groupCount = validGroups.reduce((prev, curr) =>
      Math.abs(curr - state.setup.groupCount) < Math.abs(prev - state.setup.groupCount) ? curr : prev
    );
  }

  const validKoSizes = TournamentEngine.validKnockoutSizes(count, state.setup.groupCount);
  if (!validKoSizes.includes(state.setup.knockoutSize)) {
    state.setup.knockoutSize = TournamentEngine.defaultKnockoutSize(count, state.setup.groupCount);
  }

  const sizes = TournamentEngine.groupSizes(count, state.setup.groupCount);
  const totalGroupMatches = sizes.reduce((acc, n) => acc + (n * (n - 1)) / 2, 0);

  const groupChipsHtml = validGroups
    .map((g) => {
      const active = g === state.setup.groupCount ? "btn-dark" : "btn-light border";
      return `<button type="button" class="btn btn-sm ${active} tnum fw-bold" data-gcount="${g}">
        ${TournamentEngine.describeGroupSplit(count, g)}
      </button>`;
    })
    .join("");

  const koChipsHtml = validKoSizes
    .map((koSize) => {
      const active = koSize === state.setup.knockoutSize ? "btn-dark" : "btn-light border";
      const label = TournamentEngine.describeKnockoutChoice(count, state.setup.groupCount, koSize);
      return `<button type="button" class="btn btn-sm ${active} tnum fw-bold" data-kosize="${koSize}">
        ${label}
      </button>`;
    })
    .join("");

  const inputsHtml = names
    .map(
      (n, i) => `
      <div class="col-12 col-md-6">
        <div class="input-group">
          <span class="input-group-text bg-white text-secondary fw-bold tnum">${i + 1}.</span>
          <input type="text" class="form-control bg-white" data-team-idx="${i}" value="${escapeHtml(n)}" placeholder="Ej. Mikel y Rubas" />
        </div>
      </div>`
    )
    .join("");

  return `
    <header class="bar-header d-flex align-items-center justify-content-between gap-3 mb-4">
      <div class="sign">
        <span class="ball"></span>
        <h1>Nuevo torneo</h1>
      </div>
      <button id="btn-setup-back" class="btn-tactile">
        <i class="bi bi-arrow-left me-1"></i> Volver
      </button>
    </header>

    <div class="row justify-content-center">
      <div class="col-12 col-lg-9">
        <div class="cab p-4 mb-4">
          <div class="mb-3">
            <label class="form-label fw-bold text-secondary small text-uppercase" for="input-tournament-name">Nombre del cartel</label>
            <input id="input-tournament-name" class="form-control form-control-lg bg-white fw-bold" type="text" value="${escapeHtml(name)}" />
          </div>

          <hr class="my-3" />

          <div class="d-flex justify-content-between align-items-center">
            <div>
              <div class="fw-bold">Parejas inscritas</div>
              <small class="text-secondary">Entre 4 y 24 parejas</small>
            </div>
            <div class="d-flex align-items-center gap-3">
              <button id="btn-dec-count" class="btn-tactile px-3" ${count <= 4 ? "disabled" : ""}>−</button>
              <span class="fs-3 fw-black tnum" style="font:italic 900 28px var(--exp);">${count}</span>
              <button id="btn-inc-count" class="btn-tactile px-3" ${count >= 24 ? "disabled" : ""}>+</button>
            </div>
          </div>

          <hr class="my-3" />

          <div class="d-flex justify-content-between align-items-center mb-2">
            <span class="fw-bold">Formato de grupos</span>
            <span class="badge text-bg-success tnum">${totalGroupMatches} partidos</span>
          </div>
          <div class="d-flex flex-wrap gap-2">${groupChipsHtml}</div>

          <hr class="my-3" />

          <div class="d-flex justify-content-between align-items-center mb-2">
            <span class="fw-bold">Inicio de eliminatorias y clasificados</span>
            <span class="badge text-bg-danger tnum">Pasan ${state.setup.knockoutSize} de ${count}</span>
          </div>
          <div class="d-flex flex-wrap gap-2">${koChipsHtml}</div>
        </div>

        <div class="cab p-4">
          <div class="d-flex justify-content-between align-items-center mb-3">
            <h5 class="fw-bold text-uppercase mb-0" style="font:italic 900 18px var(--exp);">Inscripciones</h5>
            <button id="btn-autofill" class="btn btn-link text-danger text-decoration-none fw-bold p-0">Rellenar rápido</button>
          </div>

          <div class="row g-2 mb-4">${inputsHtml}</div>

          ${error ? `<div class="alert alert-danger py-2 fw-bold">${escapeHtml(error)}</div>` : ""}

          <button id="btn-create-tournament" class="cta-red w-100 py-3">
            <span><i class="bi bi-shuffle me-2"></i>Sortear grupos y empezar</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

function bindSetupEvents() {
  document.getElementById("btn-setup-back").onclick = () => {
    state.screen = "home";
    render();
  };

  document.getElementById("input-tournament-name").oninput = (e) => {
    state.setup.name = e.target.value;
  };

  document.getElementById("btn-dec-count").onclick = () => {
    if (state.setup.count > 4) {
      state.setup.count -= 1;
      state.setup.names = state.setup.names.slice(0, state.setup.count);
      state.setup.knockoutSize = TournamentEngine.defaultKnockoutSize(
        state.setup.count,
        state.setup.groupCount
      );
      render();
    }
  };

  document.getElementById("btn-inc-count").onclick = () => {
    if (state.setup.count < 24) {
      state.setup.count += 1;
      state.setup.names.push(`Pareja ${state.setup.count}`);
      state.setup.knockoutSize = TournamentEngine.defaultKnockoutSize(
        state.setup.count,
        state.setup.groupCount
      );
      render();
    }
  };

  document.querySelectorAll("[data-gcount]").forEach((btn) => {
    btn.onclick = () => {
      state.setup.groupCount = Number(btn.dataset.gcount);
      state.setup.knockoutSize = TournamentEngine.defaultKnockoutSize(
        state.setup.count,
        state.setup.groupCount
      );
      render();
    };
  });

  document.querySelectorAll("[data-kosize]").forEach((btn) => {
    btn.onclick = () => {
      state.setup.knockoutSize = Number(btn.dataset.kosize);
      render();
    };
  });

  document.querySelectorAll("[data-team-idx]").forEach((inp) => {
    inp.oninput = (e) => {
      state.setup.names[Number(inp.dataset.teamIdx)] = e.target.value;
    };
  });

  document.getElementById("btn-autofill").onclick = () => {
    state.setup.names = Array.from({ length: state.setup.count }, (_, i) => `Pareja ${i + 1}`);
    render();
  };

  document.getElementById("btn-create-tournament").onclick = () => {
    const trimmedName = state.setup.name.trim();
    const trimmedTeams = state.setup.names.map((x) => x.trim());
    const uniqueLower = new Set(trimmedTeams.map((x) => x.toLowerCase()));

    if (!trimmedName || trimmedTeams.some((x) => !x) || uniqueLower.size !== state.setup.count) {
      state.setup.error = "Revisa que el torneo tenga nombre y no haya parejas repetidas o vacías.";
      render();
      return;
    }

    const groups = TournamentEngine.assignGroups(trimmedTeams, state.setup.groupCount);
    const teams = [];
    let teamId = 1;
    const groupedEntities = groups.map((gNames, gIdx) =>
      gNames.map((n) => {
        const entity = { id: teamId++, name: n, groupIndex: gIdx };
        teams.push(entity);
        return entity;
      })
    );

    const matches = TournamentEngine.generateGroupMatches(groupedEntities);
    const newTournament = {
      id: Date.now(),
      name: trimmedName,
      status: "GROUPS",
      knockoutSize: state.setup.knockoutSize,
      teams,
      matches,
    };

    state.tournaments.unshift(newTournament);
    state.activeTournamentId = newTournament.id;
    state.liveMatchId = null;
    state.collapsedGroups = {};
    state.activeTab = 0;
    state.matchFilter = 0;
    state.screen = "tournament";
    persistAndRender();
  };
}

function renderTournament() {
  const t = state.tournaments.find((x) => x.id === state.activeTournamentId);
  if (!t) {
    state.screen = "home";
    return renderHome();
  }

  let bodyHtml = "";
  if (state.activeTab === 0) bodyHtml = renderLiveTab(t);
  else if (state.activeTab === 1) bodyHtml = renderMatchesTab(t);
  else if (state.activeTab === 2) bodyHtml = renderGroupsTab(t);
  else bodyHtml = renderKnockoutTab(t);

  const isSecondaryView = state.activeTab === 1 || state.activeTab === 2;

  return `
    <header class="bar-header bar-header-sticky d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
      <div id="btn-tourn-back" class="sign" title="Volver al listado de torneos">
        <span class="ball"></span>
        <h1>${escapeHtml(t.name)}</h1>
      </div>
      <div class="d-flex flex-wrap align-items-center gap-2">
        <nav class="nav nav-bar-pills" role="tablist">
          <button class="nav-link ${state.activeTab === 0 ? "active" : ""}" data-tab="0">En juego</button>
          <button class="nav-link ${state.activeTab === 3 ? "active" : ""}" data-tab="3">Eliminatorias</button>
        </nav>

        <div class="dropdown">
          <button
            class="btn-tactile dropdown-toggle ${isSecondaryView ? "active-menu" : ""}"
            type="button"
            data-bs-toggle="dropdown"
            aria-expanded="false"
            title="Más pantallas y opciones"
          >
            <i class="bi bi-grid-fill"></i>
          </button>
          <ul class="dropdown-menu dropdown-menu-end bar-dropdown-menu">
            <li>
              <button class="dropdown-item ${state.activeTab === 1 ? "active" : ""}" type="button" data-tab="1">
                <i class="bi bi-list-check"></i>
                <span>Partidos</span>
              </button>
            </li>
            <li>
              <button class="dropdown-item ${state.activeTab === 2 ? "active" : ""}" type="button" data-tab="2">
                <i class="bi bi-table"></i>
                <span>Grupos</span>
              </button>
            </li>
            <li>
              <button id="btn-tourn-rules" class="dropdown-item" type="button">
                <i class="bi bi-book-half"></i>
                <span>Normas del torneo</span>
              </button>
            </li>
            <li><hr class="dropdown-divider my-1" /></li>
            <li>
              <button id="btn-tourn-list" class="dropdown-item" type="button">
                <i class="bi bi-trophy"></i>
                <span>Cambiar de torneo</span>
              </button>
            </li>
          </ul>
        </div>
      </div>
    </header>
    <div>${bodyHtml}</div>
  `;
}

// --- Pestaña 0: En juego ---
function renderLiveTab(t) {
  const queue = getPlayableQueue(t);
  let currentMatch = queue.find((m) => m.id === state.liveMatchId) || queue[0] || null;
  if (currentMatch) state.liveMatchId = currentMatch.id;

  const activeGroupIdx = currentMatch && currentMatch.phase === "GROUP" ? currentMatch.groupIndex : null;
  const groupsColumnHtml = buildGroupTablesHtml(t, activeGroupIdx, true);

  let rightPanelHtml = "";

  if (currentMatch) {
    const teamA = t.teams.find((x) => x.id === currentMatch.teamAId)?.name || "Por definir";
    const teamB = t.teams.find((x) => x.id === currentMatch.teamBId)?.name || "Por definir";
    const contextTag = describeMatchContext(t, currentMatch);

    const currIdx = queue.findIndex((m) => m.id === currentMatch.id);
    const nextMatch = queue.length > 1 ? queue[(currIdx + 1) % queue.length] : null;
    const nextTeamA = nextMatch ? t.teams.find((x) => x.id === nextMatch.teamAId)?.name || "Por definir" : null;
    const nextTeamB = nextMatch ? t.teams.find((x) => x.id === nextMatch.teamBId)?.name || "Por definir" : null;
    const nextContext = nextMatch ? describeMatchContext(t, nextMatch) : "";
    const remainingAfter = Math.max(0, queue.length - 1);

    const nextSlipHtml = nextMatch
      ? `
        <div class="slip">
          <div class="next-teams">
            <span>${escapeHtml(nextTeamA)}</span>
            <i>vs</i>
            <span>${escapeHtml(nextTeamB)}</span>
          </div>
          <div class="next-meta tnum">
            Siguiente · ${nextContext} · quedan ${remainingAfter} después de este
          </div>
        </div>`
      : `
        <div class="slip">
          <div class="next-teams"><span>Último partido</span></div>
          <div class="next-meta">
            Siguiente · Cierre de fase
          </div>
        </div>`;

    const actionLabel =
      currentMatch.phase === "KNOCKOUT" ? "Marcar ganador" : "Introducir resultado";

    rightPanelHtml = `
      <section class="cab live-main-cab d-flex flex-column justify-content-between gap-4">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <span class="pill-live">Partido actual</span>
          <span class="ctx-label">${contextTag}</span>
          ${
            queue.length > 1
              ? `<button id="btn-live-skip-match" class="skip-link ms-auto" title="Aplazar este partido y pasar al siguiente">Saltar partido</button>`
              : ""
          }
        </div>

        <div class="field d-flex flex-column justify-content-center">
          <div class="plates">
            <div class="plate r">
              <span>Barra roja</span>
              <strong>${escapeHtml(teamA)}</strong>
            </div>
            <div class="vs-badge">VS</div>
            <div class="plate b">
              <span>Barra azul</span>
              <strong>${escapeHtml(teamB)}</strong>
            </div>
          </div>
        </div>

        <div class="row g-3 align-items-stretch">
          <div class="col-12 col-md-4">
            <button id="btn-live-enter-score" class="cta-red w-100 h-100" data-live-id="${currentMatch.id}">
              <i class="bi bi-pencil-square fs-5"></i>
              <span>${actionLabel}</span>
            </button>
          </div>
          <div class="col-12 col-md-8">
            ${nextSlipHtml}
          </div>
        </div>
      </section>
    `;
  } else if (t.status === "GROUPS") {
    rightPanelHtml = `
      <section class="cab live-main-cab d-flex flex-column justify-content-center">
        <div class="field d-flex flex-column justify-content-center text-center py-5">
          <div class="plates">
            <div class="plate gold">
              <span>Liguilla completada</span>
              <strong>Todos los grupos cerrados</strong>
            </div>
          </div>
          <button id="btn-live-gen-ko" class="cta-red mx-auto mt-4 px-5 py-3">
            <span>Generar eliminatorias</span>
          </button>
        </div>
      </section>
    `;
  } else {
    const ko = t.matches.filter((m) => m.phase === "KNOCKOUT");
    const finalMatch = ko.find((m) => m.round === 1 && m.matchOrder === 0 && m.isFinished);
    const champId = finalMatch
      ? finalMatch.scoreA > finalMatch.scoreB
        ? finalMatch.teamAId
        : finalMatch.teamBId
      : null;
    const champName = t.teams.find((x) => x.id === champId)?.name || "Campeones";

    rightPanelHtml = `
      <section class="cab live-main-cab d-flex flex-column justify-content-center">
        <div class="field d-flex flex-column justify-content-center text-center py-5">
          <div class="plates">
            <div class="plate gold">
              <span>🏆 Campeones del torneo</span>
              <strong>${escapeHtml(champName)}</strong>
            </div>
          </div>
          <button id="btn-live-see-podium" class="btn-tactile-ink mx-auto mt-4">
            Ver podio y cuadro final
          </button>
        </div>
      </section>
    `;
  }

  return `
    <div class="row g-4 align-items-start">
      <div class="col-12 col-lg-4 order-2 order-lg-1">
        <div class="live-groups-list d-flex flex-column gap-3">
          ${groupsColumnHtml}
        </div>
      </div>
      <div class="col-12 col-lg-8 order-1 order-lg-2 live-sticky-panel">
        ${rightPanelHtml}
      </div>
    </div>
  `;
}

// --- Pestaña 1: Partidos ---
function renderMatchesTab(t) {
  const groupMatches = t.matches
    .filter((m) => m.phase === "GROUP")
    .sort((a, b) => a.matchOrder - b.matchOrder || a.id - b.id);
  const pendingCount = groupMatches.filter((m) => !m.isFinished).length;

  const visible = groupMatches.filter((m) => {
    if (state.matchFilter === 1) return !m.isFinished;
    if (state.matchFilter === 2) return m.isFinished;
    return true;
  });

  const banner =
    pendingCount === 0 && t.status === "GROUPS"
      ? `<div class="cab p-3 mb-4 d-flex flex-wrap justify-content-between align-items-center gap-2">
           <span class="fw-bold text-success">Todos los partidos de grupos están jugados</span>
           <button id="btn-go-knockout" class="cta-red py-2 px-3" style="font-size:15px;">
             <span>Ir a eliminatorias →</span>
           </button>
         </div>`
      : "";

  const cards = visible
    .map((m) => {
      const seq = groupMatches.findIndex((x) => x.id === m.id) + 1;
      const groupLetter = String.fromCharCode(65 + (m.groupIndex || 0));
      const nameA = t.teams.find((x) => x.id === m.teamAId)?.name || "Por definir";
      const nameB = t.teams.find((x) => x.id === m.teamBId)?.name || "Por definir";
      const aWon = m.isFinished && m.scoreA > m.scoreB;
      const bWon = m.isFinished && m.scoreB > m.scoreA;
      const isCurrent = m.id === state.liveMatchId && !m.isFinished;

      return `
        <div class="col-12 col-md-6 col-lg-4">
          <div class="match-card clickable h-100 ${isCurrent ? "cur" : ""}" data-match-id="${m.id}">
            <div class="m-head">
              <span class="tnum">Partido ${seq}</span>
              <span>Grupo ${groupLetter}</span>
            </div>
            <div class="bar-row ${aWon ? "win" : ""}">
              <span>${escapeHtml(nameA)}</span>
              ${beadsHtml(m.isFinished ? m.scoreA : 0)}
            </div>
            <div class="bar-row blue ${bWon ? "win" : ""}">
              <span>${escapeHtml(nameB)}</span>
              ${beadsHtml(m.isFinished ? m.scoreB : 0)}
            </div>
            <div class="sets-foot tnum">
              ${m.isFinished && m.gameScores ? escapeHtml(m.gameScores.replace(/,\s*/g, "  ·  ")) : "Pulsa para anotar el resultado"}
            </div>
          </div>
        </div>`;
    })
    .join("");

  return `
    <div class="d-flex flex-wrap gap-2 mb-4">
      <button class="chip-filter ${state.matchFilter === 0 ? "active" : ""}" data-filter="0">Todos (${groupMatches.length})</button>
      <button class="chip-filter ${state.matchFilter === 1 ? "active" : ""}" data-filter="1">Pendientes (${pendingCount})</button>
      <button class="chip-filter ${state.matchFilter === 2 ? "active" : ""}" data-filter="2">Jugados (${groupMatches.length - pendingCount})</button>
    </div>
    ${banner}
    <div class="row g-3">${cards}</div>
  `;
}

// --- Tablas de Grupos con colapsado individual ---
function buildGroupTablesHtml(t, highlightGroupIdx = null, stacked = false) {
  const groupMatches = t.matches.filter((m) => m.phase === "GROUP");
  const groupsMap = new Map();
  for (const team of t.teams) {
    if (!groupsMap.has(team.groupIndex)) groupsMap.set(team.groupIndex, []);
    groupsMap.get(team.groupIndex).push(team);
  }
  const sortedKeys = Array.from(groupsMap.keys()).sort((a, b) => a - b);
  const { directPerGroup, extraWildcards } = TournamentEngine.getQualificationRules(
    t.teams.length,
    sortedKeys.length,
    t.knockoutSize
  );

  // Calcular qué grupos obtienen la plaza extra por mejor siguiente clasificado
  const wildcardGroupSet = new Set();
  if (extraWildcards > 0) {
    const candidates = sortedKeys
      .map((gIdx) => {
        const gTeams = groupsMap.get(gIdx);
        const st = TournamentEngine.calculateStandings(
          gTeams,
          groupMatches.filter((m) => m.groupIndex === gIdx)
        );
        return st[directPerGroup] ? { gIdx, row: st[directPerGroup] } : null;
      })
      .filter(Boolean)
      .sort((a, b) => TournamentEngine.compareStandingRows(a.row, b.row))
      .slice(0, extraWildcards);

    candidates.forEach((c) => wildcardGroupSet.add(c.gIdx));
  }

  const cardsHtml = sortedKeys
    .map((gIdx) => {
      const gTeams = groupsMap.get(gIdx);
      const standings = TournamentEngine.calculateStandings(
        gTeams,
        groupMatches.filter((m) => m.groupIndex === gIdx)
      );
      const letter = String.fromCharCode(65 + gIdx);
      const isHighlighted = highlightGroupIdx === gIdx;
      const isCollapsed = !!state.collapsedGroups[gIdx];
      const qualSlots = directPerGroup + (wildcardGroupSet.has(gIdx) ? 1 : 0);

      const rowsHtml = standings
        .map((row, idx) => {
          const qual = idx < qualSlots;
          const gd = row.goalsFor - row.goalsAgainst;
          return `
            <tr class="${qual ? "q" : ""}">
              <td>${idx + 1}</td>
              <td>${escapeHtml(row.team.name)}</td>
              <td>${row.played}</td>
              <td>${gd > 0 ? `+${gd}` : gd}</td>
              <td>${row.points}</td>
            </tr>`;
        })
        .join("");

      const cardContent = `
        <section class="slate ${isHighlighted ? "cur" : ""} ${stacked || isCollapsed ? "" : "h-100"}">
          <div class="slate-header" data-toggle-group="${gIdx}">
            <div class="d-flex align-items-center gap-2">
              <i class="bi ${isCollapsed ? "bi-chevron-right" : "bi-chevron-down"} small"></i>
              <span>Grupo ${letter}</span>
            </div>
            ${
              isHighlighted
                ? `<span class="badge-playing-now">jugando ahora</span>`
                : `<span class="small fw-semibold opacity-75" style="font-style:normal;text-transform:none;">${gTeams.length} parejas</span>`
            }
          </div>
          ${
            isCollapsed
              ? ""
              : `<table>
                   <thead>
                     <tr>
                       <th>#</th>
                       <th>Pareja</th>
                       <th>PJ</th>
                       <th>DG</th>
                       <th>Pts</th>
                     </tr>
                   </thead>
                   <tbody>${rowsHtml}</tbody>
                 </table>`
          }
        </section>`;

      return stacked ? cardContent : `<div class="col-12 col-lg-6">${cardContent}</div>`;
    })
    .join("");

  return stacked ? cardsHtml : `<div class="row g-4">${cardsHtml}</div>`;
}

function renderGroupsTab(t) {
  const groupCount = new Set(t.teams.map((x) => x.groupIndex)).size;
  const { koSize } = TournamentEngine.getQualificationRules(t.teams.length, groupCount, t.knockoutSize);
  const startLabel = koSize === 8 ? "Cuartos (8)" : koSize === 4 ? "Semifinales (4)" : "Final (2)";

  return `
    ${buildGroupTablesHtml(t, null, false)}
    <p class="legend-chalk mt-3">
      <b>Marcados en verde</b> los ${koSize} clasificados que avanzan a <b>${startLabel}</b>. Si hay empate, manda la diferencia de partidas, diferencia de goles y goles a favor.
    </p>
  `;
}

// --- Pestaña 3: Eliminatorias y Podio ---
function renderKnockoutTab(t) {
  const pending = t.matches.filter((m) => m.phase === "GROUP" && !m.isFinished).length;
  const knockout = t.matches
    .filter((m) => m.phase === "KNOCKOUT")
    .sort((a, b) => (b.round || 0) - (a.round || 0) || a.matchOrder - b.matchOrder);

  if (t.status === "GROUPS") {
    const groupCount = new Set(t.teams.map((x) => x.groupIndex)).size;
    const { koSize } = TournamentEngine.getQualificationRules(t.teams.length, groupCount, t.knockoutSize);
    const startLabel =
      koSize === 8 ? "Cuartos de final (8 parejas)" : koSize === 4 ? "Semifinales (4 parejas)" : "Gran Final (2 parejas)";

    return `
      <section class="cab knockout-cab">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            <span class="pill-live ${pending === 0 ? "gold-dot" : ""}">Eliminatorias</span>
            <span class="ctx-label">
              ${pending > 0 ? `Fase de grupos en curso · faltan ${pending} partidos` : `Inicio previsto: ${startLabel}`}
            </span>
          </div>
          <div class="d-flex gap-2">
            <span class="rounded-circle" style="width:12px;height:12px;background:var(--red);"></span>
            <span class="rounded-circle" style="width:12px;height:12px;background:var(--blue);"></span>
          </div>
        </div>

        <div class="field knockout-field justify-content-center text-center">
          <div class="plates w-100">
            <div class="plate gold">
              <span>${pending > 0 ? "Fase de grupos en curso" : "Liguilla completada"}</span>
              <strong>${pending > 0 ? `Faltan ${pending} partidos` : `Listos para ${startLabel}`}</strong>
            </div>
            <button id="btn-generate-bracket" class="cta-red px-5 py-3" ${pending > 0 ? "disabled" : ""}>
              <span><i class="bi bi-trophy-fill me-2"></i>Generar eliminatorias</span>
            </button>
          </div>
        </div>
      </section>`;
  }

  let podiumHtml = "";
  const finalMatch = knockout.find((m) => m.round === 1 && m.matchOrder === 0 && m.isFinished);
  const thirdMatch = knockout.find((m) => m.round === 1 && m.matchOrder === 1 && m.isFinished);

  if (t.status === "FINISHED" && finalMatch) {
    const firstId = finalMatch.scoreA > finalMatch.scoreB ? finalMatch.teamAId : finalMatch.teamBId;
    const secondId = finalMatch.scoreA > finalMatch.scoreB ? finalMatch.teamBId : finalMatch.teamAId;
    const thirdId = thirdMatch
      ? thirdMatch.scoreA > thirdMatch.scoreB
        ? thirdMatch.teamAId
        : thirdMatch.teamBId
      : null;

    const first = t.teams.find((x) => x.id === firstId)?.name;
    const second = t.teams.find((x) => x.id === secondId)?.name;
    const third = t.teams.find((x) => x.id === thirdId)?.name;

    if (first && second) {
      const renderPodiumCol = ({ placeClass, rankText, title, teamName, gif, titleColor, isChampion }) => `
        <div class="podium-col ${placeClass}">
          <div class="podium-card">
            <div class="podium-media">
              <img src="${gif}" alt="${escapeHtml(title)} - ${escapeHtml(teamName)}" />
              <div class="podium-overlay-label" style="color:${titleColor};">${title}</div>
            </div>
            <div class="p-3 text-center">
              <span class="badge bg-dark fs-6 px-3 py-2 text-wrap lh-sm">${escapeHtml(teamName)}</span>
              ${isChampion ? `<div class="small text-secondary fw-bold mt-2">¡Enhorabuena, campeones!</div>` : ""}
            </div>
          </div>
          <div class="podium-step tnum">${rankText}</div>
        </div>`;

      const secondCol = renderPodiumCol({
        placeClass: "second",
        rankText: "2º",
        title: "SUBCAMPEONES",
        teamName: second,
        gif: "podio_plata.gif",
        titleColor: "var(--silver)",
        isChampion: false,
      });

      const firstCol = renderPodiumCol({
        placeClass: "first",
        rankText: "1º",
        title: "CAMPEONES",
        teamName: first,
        gif: "podio_oro.gif",
        titleColor: "var(--chalk-y)",
        isChampion: true,
      });

      const thirdCol = third
        ? renderPodiumCol({
            placeClass: "third",
            rankText: "3º",
            title: "TERCER PUESTO",
            teamName: third,
            gif: "podio_bronce.gif",
            titleColor: "var(--bronze)",
            isChampion: false,
          })
        : `<div></div>`;

      podiumHtml = `
        <section class="podium-section mb-4">
          <div class="d-flex justify-content-between align-items-center mb-3">
            <span style="font:italic 900 18px var(--exp);text-transform:uppercase;">🏆 PODIO FINAL · ${escapeHtml(t.name)}</span>
            <div class="d-flex gap-2">
              <span class="rounded-circle" style="width:12px;height:12px;background:var(--red);"></span>
              <span class="rounded-circle" style="width:12px;height:12px;background:var(--blue);"></span>
            </div>
          </div>
          <div class="podium-stage">
            ${secondCol}
            ${firstCol}
            ${thirdCol}
          </div>
        </section>`;
    }
  }

  const roundsDesc = Array.from(new Set(knockout.map((m) => m.round))).sort((a, b) => b - a);
  const thirdPlaceMatch = knockout.find((m) => m.round === 1 && m.matchOrder === 1);
  const mainMatches = knockout.filter((m) => !(m.round === 1 && m.matchOrder === 1));
  const firstRoundMatches = mainMatches.filter((m) => m.round === roundsDesc[0]);
  const baseSlotH = 148;
  const totalH = baseSlotH * Math.max(1, firstRoundMatches.length);
  const pendingKo = knockout.filter((m) => !m.isFinished).length;

  const colsHtml = roundsDesc
    .map((round, roundIdx) => {
      const rMatches = mainMatches.filter((m) => m.round === round).sort((a, b) => a.matchOrder - b.matchOrder);
      const slotH = baseSlotH * Math.pow(2, roundIdx);
      const label =
        round === 4 ? "Cuartos" : round === 2 ? "Semifinales" : round === 1 ? "Gran Final" : `Ronda de ${round * 2}`;

      const slotsHtml = rMatches
        .map(
          (m, idx) =>
            `<div class="bracket-slot" style="height:${slotH}px;">${renderBracketCard(t, m, round === 1, idx + 1)}</div>`
        )
        .join("");

      const thirdHtml =
        round === 1 && thirdPlaceMatch
          ? `<div class="mt-4 pt-3 border-top border-light border-opacity-25">
               <div class="bracket-round-pill bronze-pill">3.er y 4.º puesto</div>
               ${renderBracketCard(t, thirdPlaceMatch, false, 1, true)}
             </div>`
          : "";

      let connectorSvg = "";
      if (roundIdx < roundsDesc.length - 1) {
        const pairs = Math.floor(rMatches.length / 2);
        const pairH = slotH * 2;
        const halfSlot = slotH / 2;
        let paths = "";
        for (let p = 0; p < pairs; p++) {
          const topY = p * pairH + halfSlot;
          const botY = p * pairH + slotH + halfSlot;
          const midY = (topY + botY) / 2;
          paths += `<path d="M 0 ${topY} L 24 ${topY} L 24 ${botY} L 0 ${botY} M 24 ${midY} L 48 ${midY}" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="3" stroke-linecap="round"/>`;
        }
        connectorSvg = `<svg class="bracket-connectors" width="48" height="${totalH}">${paths}</svg>`;
      }

      return `
        <div class="bracket-round-col">
          <div class="bracket-round-pill ${round === 1 ? "final-pill" : ""}">
            ${round === 1 ? '<i class="bi bi-trophy-fill"></i>' : ""}
            <span>${label}</span>
          </div>
          <div class="d-flex flex-column" style="height:${totalH}px;">${slotsHtml}</div>
          ${thirdHtml}
        </div>
        ${connectorSvg}
      `;
    })
    .join("");

  return `
    ${podiumHtml}
    <section class="cab knockout-cab">
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <span class="pill-live ${pendingKo === 0 ? "gold-dot" : ""}">${pendingKo === 0 ? "Cuadro cerrado" : "Fase final"}</span>
          <span class="ctx-label">
            ${
              pendingKo > 0
                ? `Eliminación directa · ${pendingKo === 1 ? "queda 1 partido" : `quedan ${pendingKo} partidos`}`
                : "Todos los cruces decididos"
            }
          </span>
        </div>
        <div class="d-flex align-items-center gap-3">
          <small class="text-secondary fw-bold d-none d-sm-inline">Pulsa un cruce para marcar ganador</small>
          <div class="d-flex gap-2">
            <span class="rounded-circle" style="width:12px;height:12px;background:var(--red);"></span>
            <span class="rounded-circle" style="width:12px;height:12px;background:var(--blue);"></span>
          </div>
        </div>
      </div>

      <div class="field knockout-field overflow-x-auto">
        <div class="bracket-board">${colsHtml}</div>
      </div>
    </section>
  `;
}

function renderBracketCard(t, m, isFinal, slotNum = 1, isBronze = false) {
  const nameA = t.teams.find((x) => x.id === m.teamAId)?.name || "Por definir";
  const nameB = t.teams.find((x) => x.id === m.teamBId)?.name || "Por definir";
  const aWon = m.isFinished && m.scoreA > m.scoreB;
  const bWon = m.isFinished && m.scoreB > m.scoreA;
  const ready = m.teamAId != null && m.teamBId != null;
  const isPlayableNow = ready && !m.isFinished;

  const tagLeft = isFinal
    ? "🏆 Final"
    : isBronze
    ? "🥉 Bronce"
    : `Cruce ${slotNum}`;

  const statusText = m.isFinished
    ? "Decidido"
    : ready
    ? "Elegir ganador"
    : "Esperando";

  return `
    <div class="k-card ${isFinal ? "final" : ""} ${isPlayableNow ? "ready-live" : ""} ${!ready ? "disabled" : ""}" ${ready ? `data-match-id="${m.id}"` : ""}>
      <div class="k-card-head">
        <span>${tagLeft}</span>
        <span class="k-status">${statusText}</span>
      </div>
      <div class="bar-row ${aWon ? "win" : bWon ? "lost" : ""}">
        <span>${escapeHtml(nameA)}</span>
        ${aWon ? `<span class="ko-win-pill"><i class="bi bi-check-lg"></i> Pasa</span>` : ""}
      </div>
      <div class="bar-row blue ${bWon ? "win" : aWon ? "lost" : ""}">
        <span>${escapeHtml(nameB)}</span>
        ${bWon ? `<span class="ko-win-pill"><i class="bi bi-check-lg"></i> Pasa</span>` : ""}
      </div>
    </div>`;
}

function generateKnockoutForTournament(t) {
  const groupsMap = new Map();
  for (const team of t.teams) {
    if (!groupsMap.has(team.groupIndex)) groupsMap.set(team.groupIndex, []);
    groupsMap.get(team.groupIndex).push(team);
  }
  const groupedStandings = Array.from(groupsMap.keys())
    .sort((a, b) => a - b)
    .map((gIdx) =>
      TournamentEngine.calculateStandings(
        groupsMap.get(gIdx),
        t.matches.filter((m) => m.phase === "GROUP" && m.groupIndex === gIdx)
      )
    );
  const maxId = Math.max(0, ...t.matches.map((m) => m.id));
  const bracket = TournamentEngine.generateKnockoutBracket(
    groupedStandings,
    maxId + 1,
    t.knockoutSize
  );
  t.matches = [...t.matches.filter((m) => m.phase !== "KNOCKOUT"), ...bracket];
  t.status = "KNOCKOUT";
  state.liveMatchId = null;
  persistAndRender();
}

function bindTournamentEvents() {
  const t = state.tournaments.find((x) => x.id === state.activeTournamentId);
  if (!t) return;

  const goHome = () => {
    state.screen = "home";
    render();
  };
  document.getElementById("btn-tourn-back").onclick = goHome;
  const listBtn = document.getElementById("btn-tourn-list");
  if (listBtn) listBtn.onclick = goHome;
  const rulesBtn = document.getElementById("btn-tourn-rules");
  if (rulesBtn) rulesBtn.onclick = () => openRules("tournament");

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.onclick = () => {
      state.activeTab = Number(btn.dataset.tab);
      render();
    };
  });

  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.onclick = () => {
      state.matchFilter = Number(btn.dataset.filter);
      render();
    };
  });

  document.querySelectorAll("[data-toggle-group]").forEach((hdr) => {
    hdr.onclick = () => {
      const gIdx = Number(hdr.dataset.toggleGroup);
      state.collapsedGroups[gIdx] = !state.collapsedGroups[gIdx];
      render();
    };
  });

  const goKo = document.getElementById("btn-go-knockout");
  if (goKo) {
    goKo.onclick = () => {
      state.activeTab = 3;
      render();
    };
  }

  const genBracket = document.getElementById("btn-generate-bracket");
  if (genBracket) {
    genBracket.onclick = () => generateKnockoutForTournament(t);
  }

  const liveScoreBtn = document.getElementById("btn-live-enter-score");
  if (liveScoreBtn) {
    liveScoreBtn.onclick = () => {
      const match = t.matches.find((m) => m.id === Number(liveScoreBtn.dataset.liveId));
      if (match) openMatchModal(t, match);
    };
  }

  const liveSkipBtn = document.getElementById("btn-live-skip-match");
  if (liveSkipBtn) {
    liveSkipBtn.onclick = () => {
      const queue = getPlayableQueue(t);
      if (queue.length > 1) {
        const currIdx = queue.findIndex((m) => m.id === state.liveMatchId);
        const nextMatch = queue[(currIdx + 1) % queue.length];
        state.liveMatchId = nextMatch.id;
        render();
      }
    };
  }

  const liveGenKoBtn = document.getElementById("btn-live-gen-ko");
  if (liveGenKoBtn) {
    liveGenKoBtn.onclick = () => generateKnockoutForTournament(t);
  }

  const livePodiumBtn = document.getElementById("btn-live-see-podium");
  if (livePodiumBtn) {
    livePodiumBtn.onclick = () => {
      state.activeTab = 3;
      render();
    };
  }

  document.querySelectorAll("[data-match-id]").forEach((card) => {
    card.onclick = () => {
      const match = t.matches.find((m) => m.id === Number(card.dataset.matchId));
      if (!match || match.teamAId == null || match.teamBId == null) return;
      openMatchModal(t, match);
    };
  });
}

// --- Modal de Papel para actas de partido ---
function openMatchModal(t, match) {
  const modalEl = document.getElementById("matchModal");
  const box = document.getElementById("modal-box");
  if (!bsModalInstance) {
    bsModalInstance = new bootstrap.Modal(modalEl);
  }

  const teamA = t.teams.find((x) => x.id === match.teamAId)?.name || "Por definir";
  const teamB = t.teams.find((x) => x.id === match.teamBId)?.name || "Por definir";

  if (match.phase === "GROUP") {
    const existing = TournamentEngine.parseGameScores(match.gameScores);
    const games = [
      { a: existing[0]?.[0] ?? null, b: existing[0]?.[1] ?? null },
      { a: existing[1]?.[0] ?? null, b: existing[1]?.[1] ?? null },
      { a: existing[2]?.[0] ?? null, b: existing[2]?.[1] ?? null },
    ];

    const validGame = (g) =>
      g.a !== null && g.b !== null && ((g.a === 5 && g.b >= 0 && g.b <= 4) || (g.b === 5 && g.a >= 0 && g.a <= 4));

    const drawGroupDialog = () => {
      const g1Ok = validGame(games[0]);
      const g2Ok = validGame(games[1]);
      const w2A = (g1Ok && games[0].a > games[0].b ? 1 : 0) + (g2Ok && games[1].a > games[1].b ? 1 : 0);
      const w2B = (g1Ok && games[0].b > games[0].a ? 1 : 0) + (g2Ok && games[1].b > games[1].a ? 1 : 0);
      const needsG3 = g1Ok && g2Ok && w2A === 1 && w2B === 1;
      const g3Ok = validGame(games[2]);

      const totalA = w2A + (needsG3 && g3Ok && games[2].a > games[2].b ? 1 : 0);
      const totalB = w2B + (needsG3 && g3Ok && games[2].b > games[2].a ? 1 : 0);
      const isComplete = (totalA === 2 || totalB === 2) && (!needsG3 || g3Ok);

      const renderPicker = (idx) => `
        <div>
          <div class="small fw-bold text-secondary mb-2">Set ${idx + 1}</div>
          <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
            <span class="small fw-bold lh-sm" style="color:var(--red);">${escapeHtml(teamA)}</span>
            <div class="d-flex gap-1 flex-shrink-0">
              ${[0, 1, 2, 3, 4, 5]
                .map(
                  (g) =>
                    `<button type="button" class="btn rounded-2 goal-btn tnum ${
                      games[idx].a === g ? "active-red" : ""
                    }" data-g="${idx}" data-side="a" data-val="${g}">${g}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="d-flex align-items-center justify-content-between gap-2">
            <span class="small fw-bold lh-sm" style="color:var(--blue);">${escapeHtml(teamB)}</span>
            <div class="d-flex gap-1 flex-shrink-0">
              ${[0, 1, 2, 3, 4, 5]
                .map(
                  (g) =>
                    `<button type="button" class="btn rounded-2 goal-btn tnum ${
                      games[idx].b === g ? "active-blue" : ""
                    }" data-g="${idx}" data-side="b" data-val="${g}">${g}</button>`
                )
                .join("")}
            </div>
          </div>
        </div>`;

      box.innerHTML = `
        <div class="modal-header border-bottom-0 pb-0">
          <div class="min-w-0">
            <h5 class="modal-title mb-0">${describeMatchContext(t, match)}</h5>
            <div class="small text-secondary text-truncate">Al mejor de 3 sets · 5 goles</div>
          </div>
          <span class="badge bg-dark fs-6 px-3 py-2 tnum">${totalA} - ${totalB}</span>
        </div>
        <div class="modal-body">
          ${renderPicker(0)}
          <hr class="my-3" />
          ${renderPicker(1)}
          ${needsG3 ? `<hr class="my-3" />${renderPicker(2)}` : ""}
        </div>
        <div class="modal-footer border-top-0 pt-0">
          <button type="button" class="btn-tactile" data-bs-dismiss="modal">Cancelar</button>
          <button type="button" id="modal-save" class="btn-tactile-ink" ${!isComplete ? "disabled" : ""}>Guardar resultado</button>
        </div>
      `;

      box.querySelectorAll("[data-g]").forEach((btn) => {
        btn.onclick = () => {
          const idx = Number(btn.dataset.g);
          const side = btn.dataset.side;
          const val = Number(btn.dataset.val);
          if (side === "a") {
            games[idx].a = val;
            if (val < 5) games[idx].b = 5;
            else if (games[idx].b === 5) games[idx].b = null;
          } else {
            games[idx].b = val;
            if (val < 5) games[idx].a = 5;
            else if (games[idx].a === 5) games[idx].a = null;
          }
          drawGroupDialog();
        };
      });

      document.getElementById("modal-save").onclick = () => {
        const list = [
          [games[0].a, games[0].b],
          [games[1].a, games[1].b],
        ];
        if (needsG3) list.push([games[2].a, games[2].b]);

        const queueBefore = getPlayableQueue(t);
        const currIdx = queueBefore.findIndex((m) => m.id === match.id);
        const candidateNext =
          currIdx !== -1 && queueBefore.length > 1
            ? queueBefore[(currIdx + 1) % queueBefore.length]
            : null;

        match.scoreA = totalA;
        match.scoreB = totalB;
        match.gameScores = TournamentEngine.formatGameScores(list);
        match.isFinished = true;

        const queueAfter = getPlayableQueue(t);
        if (candidateNext && queueAfter.some((m) => m.id === candidateNext.id)) {
          state.liveMatchId = candidateNext.id;
        } else {
          state.liveMatchId = queueAfter[0]?.id ?? null;
        }

        bsModalInstance.hide();
        persistAndRender();
      };
    };

    drawGroupDialog();
  } else {
    // Eliminatorias: selección directa de ganador
    let selectedSide = match.isFinished
      ? match.scoreA > match.scoreB
        ? "a"
        : "b"
      : null;

    const drawKoDialog = () => {
      box.innerHTML = `
        <div class="modal-header border-bottom-0 pb-0">
          <div>
            <h5 class="modal-title mb-0">${describeMatchContext(t, match)}</h5>
            <div class="small text-secondary">Pulsa la pareja ganadora</div>
          </div>
        </div>
        <div class="modal-body d-flex flex-column gap-3">
          <button type="button" class="ko-pick-btn r ${selectedSide === "a" ? "selected" : ""}" data-ko-winner="a">
            <div>
              <span class="ko-pick-side">Barra roja</span>
              <span class="ko-pick-name">${escapeHtml(teamA)}</span>
            </div>
            <i class="bi ${selectedSide === "a" ? "bi-trophy-fill" : "bi-circle"} fs-4"></i>
          </button>

          <button type="button" class="ko-pick-btn b ${selectedSide === "b" ? "selected" : ""}" data-ko-winner="b">
            <div>
              <span class="ko-pick-side">Barra azul</span>
              <span class="ko-pick-name">${escapeHtml(teamB)}</span>
            </div>
            <i class="bi ${selectedSide === "b" ? "bi-trophy-fill" : "bi-circle"} fs-4"></i>
          </button>
        </div>
        <div class="modal-footer border-top-0 pt-0">
          <button type="button" class="btn-tactile" data-bs-dismiss="modal">Cancelar</button>
          <button type="button" id="modal-save" class="btn-tactile-ink" ${!selectedSide ? "disabled" : ""}>Confirmar ganador</button>
        </div>
      `;

      box.querySelectorAll("[data-ko-winner]").forEach((btn) => {
        btn.onclick = () => {
          selectedSide = btn.dataset.koWinner;
          drawKoDialog();
        };
      });

      document.getElementById("modal-save").onclick = () => {
        if (!selectedSide) return;

        const queueBefore = getPlayableQueue(t);
        const currIdx = queueBefore.findIndex((m) => m.id === match.id);
        const candidateNext =
          currIdx !== -1 && queueBefore.length > 1
            ? queueBefore[(currIdx + 1) % queueBefore.length]
            : null;

        match.scoreA = selectedSide === "a" ? 1 : 0;
        match.scoreB = selectedSide === "b" ? 1 : 0;
        match.gameScores = "";
        match.isFinished = true;
        t.matches = TournamentEngine.advanceWinner(t.matches, match);

        const queueAfter = getPlayableQueue(t);
        if (candidateNext && queueAfter.some((m) => m.id === candidateNext.id)) {
          state.liveMatchId = candidateNext.id;
        } else {
          state.liveMatchId = queueAfter[0]?.id ?? null;
        }

        const allRound1Done = t.matches
          .filter((m) => m.phase === "KNOCKOUT" && m.round === 1)
          .every((m) => m.isFinished);
        if (match.round === 1 && allRound1Done) {
          t.status = "FINISHED";
          state.activeTab = 3;
        }
        bsModalInstance.hide();
        persistAndRender();
      };
    };

    drawKoDialog();
  }

  bsModalInstance.show();
}

render();
