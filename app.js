const STORAGE_KEY = "futbolin_cup_tournaments_v1";

// --- Persistencia local (localStorage) ---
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

// --- Motor del torneo (traducción exacta de TournamentEngine.kt) ---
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

    return Array.from(stats.values()).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      const gdA = a.gamesFor - a.gamesAgainst;
      const gdB = b.gamesFor - b.gamesAgainst;
      if (gdB !== gdA) return gdB - gdA;
      const goalDiffA = a.goalsFor - a.goalsAgainst;
      const goalDiffB = b.goalsFor - b.goalsAgainst;
      if (goalDiffB !== goalDiffA) return goalDiffB - goalDiffA;
      if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
      return a.team.id - b.team.id;
    });
  },

  generateKnockoutBracket(groupStandings, startId = 1000) {
    const totalTeams = groupStandings.reduce((acc, g) => acc + g.length, 0);
    const numGroups = groupStandings.length;
    let seeded = [];

    if (numGroups === 1) {
      const top4 = groupStandings[0].slice(0, 4).map((r) => r.team);
      seeded = top4.length === 4 ? [top4[0], top4[3], top4[1], top4[2]] : top4;
    } else if (numGroups === 2 && totalTeams >= 8) {
      const gA = groupStandings[0].slice(0, 4).map((r) => r.team);
      const gB = groupStandings[1].slice(0, 4).map((r) => r.team);
      seeded = [gA[0], gB[3], gB[1], gA[2], gB[0], gA[3], gA[1], gB[2]];
    } else if (numGroups === 2) {
      const gA = groupStandings[0].slice(0, 2).map((r) => r.team);
      const gB = groupStandings[1].slice(0, 2).map((r) => r.team);
      seeded = [gA[0], gB[1], gB[0], gA[1]];
    } else if (numGroups === 3) {
      const topTwo = groupStandings.flatMap((g) => g.slice(0, 2));
      const bestThirds = groupStandings
        .map((g) => g[2])
        .filter(Boolean)
        .sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points;
          const gdDiff = (b.gamesFor - b.gamesAgainst) - (a.gamesFor - a.gamesAgainst);
          if (gdDiff !== 0) return gdDiff;
          return (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst);
        })
        .slice(0, 2);
      const all8 = [...topTwo, ...bestThirds].map((r) => r.team);
      seeded = [all8[0], all8[7], all8[3], all8[4], all8[1], all8[6], all8[2], all8[5]];
    } else {
      const firsts = groupStandings.map((g) => g[0]?.team).filter(Boolean);
      const seconds = groupStandings.map((g) => g[1]?.team).filter(Boolean).reverse();
      for (let i = 0; i < Math.min(firsts.length, seconds.length); i++) {
        seeded.push(firsts[i], seconds[i]);
      }
    }

    const bracketSize = seeded.length >= 8 ? 8 : seeded.length >= 4 ? 4 : 2;
    const finalSeeds = seeded.slice(0, bracketSize);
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
  screen: "home", // home | setup | tournament
  tournaments: loadTournaments(),
  activeTournamentId: null,
  activeTab: 0, // 0: Partidos, 1: Grupos, 2: Eliminatorias
  matchFilter: 0, // 0: Todos, 1: Pendientes, 2: Jugados
  setup: {
    name: "Torneo del bar",
    count: 8,
    groupCount: 2,
    names: Array.from({ length: 8 }, (_, i) => `Pareja ${i + 1}`),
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

// --- Renderizado de pantallas ---
function render() {
  const root = document.getElementById("app");
  if (state.screen === "home") {
    root.innerHTML = renderHome();
    bindHomeEvents();
  } else if (state.screen === "setup") {
    root.innerHTML = renderSetup();
    bindSetupEvents();
  } else if (state.screen === "tournament") {
    root.innerHTML = renderTournament();
    bindTournamentEvents();
  }
}

function renderHome() {
  const statusMap = {
    GROUPS: ["Fase de grupos", "var(--turf-green)"],
    KNOCKOUT: ["Eliminatorias", "var(--presas-crimson)"],
    FINISHED: ["Finalizado", "var(--rotulo-gold)"],
  };

  const listHtml =
    state.tournaments.length === 0
      ? `<div class="card">
           <h3 style="margin-bottom:6px;">Ningún torneo en marcha</h3>
           <p class="subtitle">Monta una liguilla con fase de grupos y cruces directos entre 4 y 24 parejas.</p>
         </div>`
      : state.tournaments
          .map((t) => {
            const [label, color] = statusMap[t.status] || [t.status, "var(--grip-muted)"];
            return `
              <div class="card tournament-card" data-open-id="${t.id}">
                <div>
                  <div class="tournament-title">${escapeHtml(t.name)}</div>
                  <div class="status-row">
                    <span class="status-dot" style="background:${color}"></span>
                    <span>${label} · ${t.teams.length} parejas</span>
                  </div>
                </div>
                <button class="icon-btn danger" data-delete-id="${t.id}" title="Borrar torneo">🗑</button>
              </div>`;
          })
          .join("");

  return `
    <div class="crimson-strip"></div>
    <header class="home-header">
      <div>
        <h1>Futbolín Cup</h1>
        <p class="subtitle">Al mejor de 3 partidas · 5 goles</p>
      </div>
      <div class="dots">
        <span class="dot crimson"></span>
        <span class="dot green"></span>
      </div>
    </header>
    <div class="btn-secondary-bar">
      <button id="btn-export-all" class="btn-outline-sm">Exportar copia</button>
      <button id="btn-import-all" class="btn-outline-sm">Importar JSON</button>
    </div>
    <main class="container">${listHtml}</main>
    <button id="btn-new-tournament" class="fab">+ Crear torneo</button>
  `;
}

function bindHomeEvents() {
  document.getElementById("btn-new-tournament").onclick = () => {
    state.setup.error = null;
    state.screen = "setup";
    render();
  };

  document.querySelectorAll("[data-open-id]").forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest("[data-delete-id]")) return;
      const id = Number(el.dataset.openId);
      const t = state.tournaments.find((x) => x.id === id);
      state.activeTournamentId = id;
      state.activeTab = t && (t.status === "KNOCKOUT" || t.status === "FINISHED") ? 2 : 0;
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

function renderSetup() {
  const { name, count, names, error } = state.setup;
  const validGroups = TournamentEngine.validGroupCounts(count);
  if (!validGroups.includes(state.setup.groupCount)) {
    state.setup.groupCount = validGroups.reduce((prev, curr) =>
      Math.abs(curr - state.setup.groupCount) < Math.abs(prev - state.setup.groupCount) ? curr : prev
    );
  }
  const sizes = TournamentEngine.groupSizes(count, state.setup.groupCount);
  const totalGroupMatches = sizes.reduce((acc, n) => acc + (n * (n - 1)) / 2, 0);

  const chipsHtml = validGroups
    .map((g) => {
      const active = g === state.setup.groupCount ? "active" : "";
      return `<button type="button" class="chip-btn tnum ${active}" data-gcount="${g}">
        ${TournamentEngine.describeGroupSplit(count, g)}
      </button>`;
    })
    .join("");

  const inputsHtml = names
    .map(
      (n, i) => `
      <div class="team-input-row">
        <span class="team-prefix tnum">${i + 1}.</span>
        <input type="text" data-team-idx="${i}" value="${escapeHtml(n)}" placeholder="Pareja ${i + 1}" />
      </div>`
    )
    .join("");

  return `
    <div class="sub-topbar">
      <div class="sub-topbar-row">
        <button id="btn-setup-back" class="icon-btn" title="Volver">←</button>
        <h2>Nuevo torneo</h2>
      </div>
    </div>
    <main class="container">
      <div class="card">
        <label class="field-label" for="input-tournament-name">Nombre del torneo</label>
        <input id="input-tournament-name" class="text-input" type="text" value="${escapeHtml(name)}" />
        <div class="divider"></div>
        <div class="stepper-row">
          <div>
            <div style="font-weight:700;">Parejas</div>
            <div class="subtitle">Entre 4 y 24 parejas</div>
          </div>
          <div class="stepper-controls">
            <button id="btn-dec-count" class="stepper-btn" ${count <= 4 ? "disabled" : ""}>−</button>
            <span class="stepper-count tnum">${count}</span>
            <button id="btn-inc-count" class="stepper-btn" ${count >= 24 ? "disabled" : ""}>+</button>
          </div>
        </div>
        <div class="divider"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span style="font-weight:700;">Formato de grupos</span>
          <span class="tnum" style="color:var(--turf-green);font-weight:700;font-size:0.84rem;">${totalGroupMatches} partidos</span>
        </div>
        <div class="chips-scroll">${chipsHtml}</div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-weight:700;">Inscripciones</span>
        <button id="btn-autofill" class="link-crimson">Rellenar rápido</button>
      </div>

      ${inputsHtml}
      ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

      <button id="btn-create-tournament" class="btn-primary">Sortear grupos y empezar</button>
    </main>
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
      render();
    }
  };

  document.getElementById("btn-inc-count").onclick = () => {
    if (state.setup.count < 24) {
      state.setup.count += 1;
      state.setup.names.push(`Pareja ${state.setup.count}`);
      render();
    }
  };

  document.querySelectorAll("[data-gcount]").forEach((btn) => {
    btn.onclick = () => {
      state.setup.groupCount = Number(btn.dataset.gcount);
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
      teams,
      matches,
    };

    state.tournaments.unshift(newTournament);
    state.activeTournamentId = newTournament.id;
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
  if (state.activeTab === 0) bodyHtml = renderMatchesTab(t);
  else if (state.activeTab === 1) bodyHtml = renderGroupsTab(t);
  else bodyHtml = renderKnockoutTab(t);

  return `
    <div class="sub-topbar">
      <div class="sub-topbar-row">
        <button id="btn-tourn-back" class="icon-btn" title="Volver">←</button>
        <h2>${escapeHtml(t.name)}</h2>
      </div>
      <div class="segment-bar">
        <button class="segment-btn ${state.activeTab === 0 ? "active" : ""}" data-tab="0">Partidos</button>
        <button class="segment-btn ${state.activeTab === 1 ? "active" : ""}" data-tab="1">Grupos</button>
        <button class="segment-btn ${state.activeTab === 2 ? "active" : ""}" data-tab="2">Eliminatorias</button>
      </div>
    </div>
    <main class="container">${bodyHtml}</main>
  `;
}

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
      ? `<div class="banner-green">
           <span>Todos los partidos jugados</span>
           <button id="btn-go-knockout" class="link-crimson">Ir a eliminatorias →</button>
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

      return `
        <div class="match-card" data-match-id="${m.id}">
          <div class="match-meta">
            <span class="idx tnum">Partido ${seq}</span>
            <span class="grp">Grupo ${groupLetter}</span>
          </div>
          <div class="match-body">
            <div class="match-teams">
              <div class="team-line ${aWon ? "winner" : ""}">${escapeHtml(nameA)}</div>
              <div class="team-line ${bWon ? "winner" : ""}">${escapeHtml(nameB)}</div>
              ${m.isFinished && m.gameScores ? `<div class="game-scores-sub tnum">${escapeHtml(m.gameScores)}</div>` : ""}
            </div>
            ${
              m.isFinished
                ? `<div class="match-scores-col tnum">
                     <span class="score-num ${aWon ? "winner" : ""}">${m.scoreA}</span>
                     <span class="score-num ${bWon ? "winner" : ""}">${m.scoreB}</span>
                   </div>`
                : `<span style="color:var(--hairline-border);font-weight:700;">—</span>`
            }
          </div>
        </div>`;
    })
    .join("");

  return `
    <div class="filter-row">
      <button class="pill-btn ${state.matchFilter === 0 ? "active" : ""}" data-filter="0">Todos (${groupMatches.length})</button>
      <button class="pill-btn ${state.matchFilter === 1 ? "active" : ""}" data-filter="1">Pendientes (${pendingCount})</button>
      <button class="pill-btn ${state.matchFilter === 2 ? "active" : ""}" data-filter="2">Jugados</button>
    </div>
    ${banner}
    ${cards}
  `;
}

function renderGroupsTab(t) {
  const groupMatches = t.matches.filter((m) => m.phase === "GROUP");
  const groupsMap = new Map();
  for (const team of t.teams) {
    if (!groupsMap.has(team.groupIndex)) groupsMap.set(team.groupIndex, []);
    groupsMap.get(team.groupIndex).push(team);
  }
  const sortedKeys = Array.from(groupsMap.keys()).sort((a, b) => a - b);
  const qualifiersPerGroup =
    sortedKeys.length === 1 ? 4 : sortedKeys.length === 2 && t.teams.length >= 8 ? 4 : 2;

  return sortedKeys
    .map((gIdx) => {
      const gTeams = groupsMap.get(gIdx);
      const standings = TournamentEngine.calculateStandings(
        gTeams,
        groupMatches.filter((m) => m.groupIndex === gIdx)
      );
      const letter = String.fromCharCode(65 + gIdx);

      const rowsHtml = standings
        .map((row, idx) => {
          const qual = idx < qualifiersPerGroup;
          const gd = row.goalsFor - row.goalsAgainst;
          return `
            <div class="standings-row">
              <div class="qual-bar ${qual ? "active" : ""}"></div>
              <span class="rank-num tnum ${qual ? "active" : ""}">${idx + 1}</span>
              <span class="standings-team ${qual ? "active" : ""}">${escapeHtml(row.team.name)}</span>
              <span class="stat-cell tnum">${row.played}</span>
              <span class="stat-cell tnum">${gd > 0 ? `+${gd}` : gd}</span>
              <span class="stat-cell pts tnum">${row.points}</span>
            </div>`;
        })
        .join("");

      return `
        <div class="group-card">
          <div class="standings-header">
            <span style="flex:1;color:var(--grip-ink);font-size:1rem;font-weight:700;">Grupo ${letter}</span>
            <span class="stat-cell">PJ</span>
            <span class="stat-cell">DG</span>
            <span class="stat-cell" style="text-align:right;">Pts</span>
          </div>
          ${rowsHtml}
        </div>`;
    })
    .join("");
}

function renderKnockoutTab(t) {
  const pending = t.matches.filter((m) => m.phase === "GROUP" && !m.isFinished).length;
  const knockout = t.matches
    .filter((m) => m.phase === "KNOCKOUT")
    .sort((a, b) => (b.round || 0) - (a.round || 0) || a.matchOrder - b.matchOrder);

  if (t.status === "GROUPS") {
    return `
      <div class="card">
        <h3 style="margin-bottom:8px;">${
          pending > 0 ? `Faltan ${pending} partidos de grupos por cerrar` : "Fase de grupos completada"
        }</h3>
        <p class="subtitle" style="margin-bottom:16px;">${
          pending > 0
            ? "Completa los encuentros en la pestaña Partidos para sortear las eliminatorias."
            : "Ya puedes generar el cuadro eliminatorio con los clasificados de cada grupo."
        }</p>
        <button id="btn-generate-bracket" class="btn-primary" ${pending > 0 ? "disabled" : ""}>
          Generar eliminatorias
        </button>
      </div>`;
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
      podiumHtml = `
        <section class="podium-section">
          <div class="podium-heading">PODIO DEL TORNEO</div>
          <div class="podium-card champion">
            <div class="podium-media">
              <img src="podio_oro.gif" alt="Campeones - ${escapeHtml(first)}" />
              <div class="podium-overlay-label" style="color:var(--rotulo-gold);">CAMPEONES</div>
            </div>
            <div class="podium-footer">
              <div style="min-width:0;">
                <span class="podium-team-pill">${escapeHtml(first)}</span>
                <div class="podium-congrats">¡Enhorabuena, campeones!</div>
              </div>
              <div class="rank-badge" style="background:var(--rotulo-gold);">1º</div>
            </div>
          </div>
          <div class="podium-sub-row">
            <div class="podium-card">
              <div class="podium-media">
                <img src="podio_plata.gif" alt="Subcampeones - ${escapeHtml(second)}" />
                <div class="podium-overlay-label" style="color:var(--silver);">SUBCAMPEONES</div>
              </div>
              <div class="podium-footer">
                <span class="podium-team-pill">${escapeHtml(second)}</span>
                <div class="rank-badge" style="background:var(--silver);">2º</div>
              </div>
            </div>
            ${
              third
                ? `<div class="podium-card">
                     <div class="podium-media">
                       <img src="podio_bronce.gif" alt="Tercer puesto - ${escapeHtml(third)}" />
                       <div class="podium-overlay-label" style="color:var(--bronze);">TERCER PUESTO</div>
                     </div>
                     <div class="podium-footer">
                       <span class="podium-team-pill">${escapeHtml(third)}</span>
                       <div class="rank-badge" style="background:var(--bronze);">3º</div>
                     </div>
                   </div>`
                : ""
            }
          </div>
        </section>`;
    }
  }

  // Cuadro eliminatorio
  const roundsDesc = Array.from(new Set(knockout.map((m) => m.round))).sort((a, b) => b - a);
  const thirdPlaceMatch = knockout.find((m) => m.round === 1 && m.matchOrder === 1);
  const mainMatches = knockout.filter((m) => !(m.round === 1 && m.matchOrder === 1));
  const firstRoundMatches = mainMatches.filter((m) => m.round === roundsDesc[0]);
  const baseSlotH = 96;
  const totalH = baseSlotH * Math.max(1, firstRoundMatches.length);

  const colsHtml = roundsDesc
    .map((round, roundIdx) => {
      const rMatches = mainMatches.filter((m) => m.round === round).sort((a, b) => a.matchOrder - b.matchOrder);
      const slotH = baseSlotH * Math.pow(2, roundIdx);
      const label =
        round === 4 ? "Cuartos de final" : round === 2 ? "Semifinales" : round === 1 ? "Gran Final" : `Ronda de ${round * 2}`;

      const slotsHtml = rMatches
        .map((m) => `<div class="bracket-slot" style="height:${slotH}px;">${renderBracketCard(t, m, round === 1)}</div>`)
        .join("");

      const thirdHtml =
        round === 1 && thirdPlaceMatch
          ? `<div style="margin-top:18px;">
               <div class="bracket-round-title">3.er y 4.º puesto</div>
               ${renderBracketCard(t, thirdPlaceMatch, false)}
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
          paths += `<path d="M 0 ${topY} L 16 ${topY} L 16 ${botY} L 0 ${botY} M 16 ${midY} L 32 ${midY}" fill="none" stroke="var(--hairline-border)" stroke-width="1.5" stroke-linecap="round"/>`;
        }
        connectorSvg = `<svg class="bracket-connectors" width="32" height="${totalH}">${paths}</svg>`;
      }

      return `
        <div class="bracket-round-col">
          <div class="bracket-round-title ${round === 1 ? "final" : ""}">${label}</div>
          <div class="bracket-slots" style="height:${totalH}px;">${slotsHtml}</div>
          ${thirdHtml}
        </div>
        ${connectorSvg}
      `;
    })
    .join("");

  return `${podiumHtml}<div class="bracket-scroll"><div class="bracket-board">${colsHtml}</div></div>`;
}

function renderBracketCard(t, m, isFinal) {
  const nameA = t.teams.find((x) => x.id === m.teamAId)?.name || "Por definir";
  const nameB = t.teams.find((x) => x.id === m.teamBId)?.name || "Por definir";
  const aWon = m.isFinished && m.scoreA > m.scoreB;
  const bWon = m.isFinished && m.scoreB > m.scoreA;
  const ready = m.teamAId != null && m.teamBId != null;

  return `
    <div class="bracket-match-card ${isFinal ? "final" : ""} ${!ready ? "disabled" : ""}" ${
    ready ? `data-match-id="${m.id}"` : ""
  }>
      <div class="bracket-line ${aWon ? "winner" : ""}">
        <span class="name">${escapeHtml(nameA)}</span>
        ${m.isFinished ? `<span class="score tnum">${m.scoreA}</span>` : ""}
      </div>
      <div class="bracket-line-sep"></div>
      <div class="bracket-line ${bWon ? "winner" : ""}">
        <span class="name">${escapeHtml(nameB)}</span>
        ${m.isFinished ? `<span class="score tnum">${m.scoreB}</span>` : ""}
      </div>
    </div>`;
}

function bindTournamentEvents() {
  const t = state.tournaments.find((x) => x.id === state.activeTournamentId);
  if (!t) return;

  document.getElementById("btn-tourn-back").onclick = () => {
    state.screen = "home";
    render();
  };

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

  const goKo = document.getElementById("btn-go-knockout");
  if (goKo) {
    goKo.onclick = () => {
      state.activeTab = 2;
      render();
    };
  }

  const genBracket = document.getElementById("btn-generate-bracket");
  if (genBracket) {
    genBracket.onclick = () => {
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
      const bracket = TournamentEngine.generateKnockoutBracket(groupedStandings, maxId + 1);
      t.matches = [...t.matches.filter((m) => m.phase !== "KNOCKOUT"), ...bracket];
      t.status = "KNOCKOUT";
      persistAndRender();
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

// --- Modal de actas de partido ---
function openMatchModal(t, match) {
  const backdrop = document.getElementById("modal-backdrop");
  const box = document.getElementById("modal-box");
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
          <div style="font-size:0.8rem;font-weight:700;color:var(--grip-muted);">Partida ${idx + 1}</div>
          <div class="goal-strip-row">
            <span class="goal-strip-name">${escapeHtml(teamA)}</span>
            <div class="goal-buttons">
              ${[0, 1, 2, 3, 4, 5]
                .map(
                  (g) =>
                    `<button type="button" class="goal-btn tnum ${
                      games[idx].a === g ? "active-crimson" : ""
                    }" data-g="${idx}" data-side="a" data-val="${g}">${g}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="goal-strip-row">
            <span class="goal-strip-name">${escapeHtml(teamB)}</span>
            <div class="goal-buttons">
              ${[0, 1, 2, 3, 4, 5]
                .map(
                  (g) =>
                    `<button type="button" class="goal-btn tnum ${
                      games[idx].b === g ? "active-green" : ""
                    }" data-g="${idx}" data-side="b" data-val="${g}">${g}</button>`
                )
                .join("")}
            </div>
          </div>
        </div>`;

      box.innerHTML = `
        <div class="modal-header">
          <div style="min-width:0;">
            <h3>Acta del partido</h3>
            <div class="subtitle">${escapeHtml(teamA)} vs ${escapeHtml(teamB)}</div>
          </div>
          <span class="score-pill tnum">${totalA} - ${totalB}</span>
        </div>
        ${renderPicker(0)}
        <div class="divider"></div>
        ${renderPicker(1)}
        ${needsG3 ? `<div class="divider"></div>${renderPicker(2)}` : ""}
        <div class="modal-actions">
          <button id="modal-cancel" class="btn-ghost">Cancelar</button>
          <button id="modal-save" class="btn-dark" ${!isComplete ? "disabled" : ""}>Guardar</button>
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

      document.getElementById("modal-cancel").onclick = closeModal;
      document.getElementById("modal-save").onclick = () => {
        const list = [
          [games[0].a, games[0].b],
          [games[1].a, games[1].b],
        ];
        if (needsG3) list.push([games[2].a, games[2].b]);
        match.scoreA = totalA;
        match.scoreB = totalB;
        match.gameScores = TournamentEngine.formatGameScores(list);
        match.isFinished = true;
        closeModal();
        persistAndRender();
      };
    };

    drawGroupDialog();
  } else {
    let gamesA = Math.min(2, Math.max(0, match.scoreA));
    let gamesB = Math.min(2, Math.max(0, match.scoreB));

    const drawKoDialog = () => {
      const valid = (gamesA === 2 && gamesB <= 1) || (gamesB === 2 && gamesA <= 1);
      box.innerHTML = `
        <div class="modal-header">
          <div>
            <h3>Partidas ganadas · Eliminatoria</h3>
            <div class="subtitle">Al mejor de 3 partidas</div>
          </div>
        </div>
        <div class="goal-strip-row">
          <span style="flex:1;font-weight:700;">${escapeHtml(teamA)}</span>
          <div style="display:flex;gap:6px;">
            ${[0, 1, 2]
              .map(
                (v) =>
                  `<button type="button" class="bo3-btn tnum ${gamesA === v ? "active-crimson" : ""}" data-ko="a" data-v="${v}">${v}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="divider"></div>
        <div class="goal-strip-row">
          <span style="flex:1;font-weight:700;">${escapeHtml(teamB)}</span>
          <div style="display:flex;gap:6px;">
            ${[0, 1, 2]
              .map(
                (v) =>
                  `<button type="button" class="bo3-btn tnum ${gamesB === v ? "active-green" : ""}" data-ko="b" data-v="${v}">${v}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="modal-actions">
          <button id="modal-cancel" class="btn-ghost">Cancelar</button>
          <button id="modal-save" class="btn-dark" ${!valid ? "disabled" : ""}>Guardar</button>
        </div>
      `;

      box.querySelectorAll("[data-ko]").forEach((btn) => {
        btn.onclick = () => {
          const v = Number(btn.dataset.v);
          if (btn.dataset.ko === "a") {
            gamesA = v;
            if (v === 2 && gamesB === 2) gamesB = 1;
          } else {
            gamesB = v;
            if (v === 2 && gamesA === 2) gamesA = 1;
          }
          drawKoDialog();
        };
      });

      document.getElementById("modal-cancel").onclick = closeModal;
      document.getElementById("modal-save").onclick = () => {
        match.scoreA = gamesA;
        match.scoreB = gamesB;
        match.isFinished = true;
        t.matches = TournamentEngine.advanceWinner(t.matches, match);

        const allRound1Done = t.matches
          .filter((m) => m.phase === "KNOCKOUT" && m.round === 1)
          .every((m) => m.isFinished);
        if (match.round === 1 && allRound1Done) {
          t.status = "FINISHED";
        }
        closeModal();
        persistAndRender();
      };
    };

    drawKoDialog();
  }

  backdrop.classList.remove("hidden");
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeModal();
  };
}

function closeModal() {
  document.getElementById("modal-backdrop").classList.add("hidden");
}

render();
