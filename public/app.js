const app = document.querySelector("#app");
const sessionKey = "secret-santa-session";
const isAdminRoute = ["/admin", "/admin/"].includes(location.pathname);
const isLocalAdminAddress = ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(location.hostname);
const refreshIntervalMs = 1000;
let session = readSession();
if (isAdminRoute && isLocalAdminAddress) {
  session = { role: "admin" };
  localStorage.setItem(sessionKey, JSON.stringify(session));
} else if (isAdminRoute && session?.role !== "admin") {
  session = null;
}
let latestNotice = null;
let pollingTimer = null;
let addParticipantFormOpen = null;
let profileFormOpen = false;
let wheelSpinning = false;
let currentView = "auction";
let selectedMiniGame = null;
let selectedLetterJamCardId = null;
let letterJamSubmitting = false;
let letterJamDealing = false;
let letterJamHintSubmitting = false;
let jeopardyEditorOpen = false;
let jeopardyEditingCategoryId = null;
let jeopardyEditingCategoryDraft = null;
let lastJeopardySnapshot = null;
let miniJeopardySelection = null;
let lastAnimatedMindPlayId = null;
let werewolfAutomationKey = null;
let werewolfAdvanceTimer = null;
let werewolfCountdownInterval = null;
let werewolfNarrationPending = false;
let werewolfAdvanceAt = 0;
let werewolfAdvancePending = false;
let werewolfNarrationEnabled = true;
let werewolfVoicePreference = localStorage.getItem("werewolf-voice-preference") || "";
let werewolfTranscriptState = null;
let werewolfTranscriptHideTimer = null;
let werewolfCurrentStep = null;
let werewolfAudioContext = null;
let werewolfAudioSource = null;
let werewolfAudioUnlocked = false;
let werewolfAudioUnlockWaiters = [];
let werewolfAudioCleanup = null;
let werewolfNarrationController = null;
let werewolfNightCueKey = null;
let werewolfDiscussionEndKey = null;
let werewolfDiscussionInterval = null;
let werewolfDiscussionAnnouncementKey = null;
let werewolfFinishAnnouncementKey = null;
const expandedParticipantDetails = new Set();

function readSession() {
  try {
    const raw = localStorage.getItem(sessionKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function renderWheel(candidates, gamePhase = 1) {
  const colors = ["#b94b3f", "#d7a84d", "#496b54", "#eee0b9", "#6f8790", "#ce8152"];
  const center = 180;
  const radius = 172;
  const segmentAngle = 360 / candidates.length;
  const fontSize = Math.max(8, Math.min(15, 120 / candidates.length));
  const maxCharacters = Math.max(4, Math.floor(120 / fontSize));
  const sectors = candidates.map((candidate, index) => {
    const startAngle = -90 + index * segmentAngle;
    const endAngle = startAngle + segmentAngle;
    const middleAngle = (startAngle + endAngle) / 2;
    const startRadians = (startAngle * Math.PI) / 180;
    const endRadians = (endAngle * Math.PI) / 180;
    const labelRadians = (middleAngle * Math.PI) / 180;
    const startX = center + radius * Math.cos(startRadians);
    const startY = center + radius * Math.sin(startRadians);
    const endX = center + radius * Math.cos(endRadians);
    const endY = center + radius * Math.sin(endRadians);
    const labelRadius = radius * 0.62;
    const labelX = center + labelRadius * Math.cos(labelRadians);
    const labelY = center + labelRadius * Math.sin(labelRadians);
    const label = candidate.name.length > maxCharacters
      ? `${candidate.name.slice(0, maxCharacters - 1)}â€¦`
      : candidate.name;
    return `
      <path d="M ${center} ${center} L ${startX} ${startY} A ${radius} ${radius} 0 ${segmentAngle > 180 ? 1 : 0} 1 ${endX} ${endY} Z" fill="${colors[index % colors.length]}" stroke="#fffdf7" stroke-width="2"></path>
      <text data-gift-id="${escapeHtml(candidate.id)}" x="${labelX}" y="${labelY}" transform="rotate(${middleAngle} ${labelX} ${labelY})" font-size="${fontSize}" fill="${index % colors.length === 3 ? "#17251f" : "#ffffff"}" text-anchor="middle" dominant-baseline="middle"><title>${escapeHtml(candidate.name)}</title>${escapeHtml(label)}</text>`;
  }).join("");
  return `
    <div class="wheel-wrap">
      <div class="wheel-stage">
        <div class="wheel-pointer" aria-hidden="true"></div>
        <div class="wheel" id="wheel" role="img" aria-label="Spin wheel with ${candidates.length} participant gift names">
          <svg viewBox="0 0 360 360" aria-hidden="true">${sectors}</svg>
          <div class="wheel-hub">SPIN</div>
        </div>
      </div>
      <p id="wheel-result" class="wheel-result" aria-live="polite">${gamePhase === 2 ? "Spin to pick the next opened gift and its auctioneer." : "Spin to pick the first gift auctioneer."}</p>
    </div>`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function makeJoinQrSvg(value) {
  const bytes = [...new TextEncoder().encode(value)];
  if (bytes.length > 32) return "";
  const data = [];
  const appendBits = (number, length) => {
    for (let bit = length - 1; bit >= 0; bit -= 1) data.push((number >>> bit) & 1);
  };
  appendBits(0b0100, 4);
  appendBits(bytes.length, 8);
  bytes.forEach((byte) => appendBits(byte, 8));
  for (let index = 0; index < 4 && data.length < 34 * 8; index += 1) data.push(0);
  while (data.length % 8) data.push(0);
  const words = [];
  for (let index = 0; index < data.length; index += 8) {
    words.push(data.slice(index, index + 8).reduce((word, bit) => (word << 1) | bit, 0));
  }
  for (let pad = 0; words.length < 34; pad += 1) words.push(pad % 2 === 0 ? 0xec : 0x11);

  const gfMultiply = (left, right) => {
    let product = 0;
    for (let bit = 7; bit >= 0; bit -= 1) {
      product = (product << 1) ^ ((product >>> 7) * 0x11d);
      if ((right >>> bit) & 1) product ^= left;
    }
    return product;
  };
  let generator = [1];
  let root = 1;
  for (let index = 0; index < 10; index += 1) {
    const next = Array(generator.length + 1).fill(0);
    generator.forEach((coefficient, position) => {
      next[position] ^= coefficient;
      next[position + 1] ^= gfMultiply(coefficient, root);
    });
    generator = next;
    root = gfMultiply(root, 2);
  }
  const remainder = [...words, ...Array(10).fill(0)];
  for (let index = 0; index < words.length; index += 1) {
    const factor = remainder[index];
    generator.forEach((coefficient, offset) => { remainder[index + offset] ^= gfMultiply(coefficient, factor); });
  }
  const allBits = [...words, ...remainder.slice(words.length)].flatMap((word) =>
    Array.from({ length: 8 }, (_, index) => (word >>> (7 - index)) & 1));

  const size = 25;
  const matrix = Array.from({ length: size }, () => Array(size).fill(null));
  const set = (row, column, dark) => {
    if (row >= 0 && row < size && column >= 0 && column < size) matrix[row][column] = dark;
  };
  const finder = (top, left) => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const dark = inside && (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        set(top + dy, left + dx, dark);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let index = 8; index < size - 8; index += 1) {
    set(6, index, index % 2 === 0);
    set(index, 6, index % 2 === 0);
  }
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      set(18 + dy, 18 + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  for (let index = 0; index <= 5; index += 1) set(index, 8, false);
  set(7, 8, false);
  set(8, 8, false);
  set(8, 7, false);
  for (let index = 9; index < 15; index += 1) set(8, 14 - index, false);
  for (let index = 0; index < 8; index += 1) set(8, size - 1 - index, false);
  for (let index = 8; index < 15; index += 1) set(size - 15 + index, 8, false);
  set(size - 8, 8, true);

  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let vertical = 0; vertical < size; vertical += 1) {
      const row = upward ? size - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset += 1) {
        const column = right - offset;
        if (matrix[row][column] !== null) continue;
        const bit = bitIndex < allBits.length ? allBits[bitIndex] : 0;
        set(row, column, Boolean(bit ^ ((row + column) % 2 === 0)));
        bitIndex += 1;
      }
    }
    upward = !upward;
  }

  const formatData = 1 << 3;
  let formatRemainder = formatData << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((formatRemainder >>> bit) & 1) formatRemainder ^= 0x537 << (bit - 10);
  }
  const format = ((formatData << 10) | formatRemainder) ^ 0x5412;
  const formatBit = (index) => ((format >>> index) & 1) !== 0;
  for (let index = 0; index <= 5; index += 1) set(index, 8, formatBit(index));
  set(7, 8, formatBit(6));
  set(8, 8, formatBit(7));
  set(8, 7, formatBit(8));
  for (let index = 9; index < 15; index += 1) set(8, 14 - index, formatBit(index));
  for (let index = 0; index < 8; index += 1) set(8, size - 1 - index, formatBit(index));
  for (let index = 8; index < 15; index += 1) set(size - 15 + index, 8, formatBit(index));
  set(size - 8, 8, true);

  const pathData = matrix.flatMap((row, y) => row.flatMap((dark, x) =>
    dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join("");
  return `<svg class="join-qr" viewBox="0 0 33 33" role="img" aria-label="QR code to join the auction"><rect width="33" height="33" fill="white"/><path d="${pathData}" fill="#17251f"/></svg>`;
}

function renderJoinQr(addresses = []) {
  return `<section class="card join-card"><p class="eyebrow">Invite participants</p><h2>Scan to join</h2><p class="muted">Connect your phone to the same Wi-Fi, then scan this code.</p>${addresses.length
    ? addresses.map((address) => `<a class="join-link" href="${escapeHtml(address)}">${makeJoinQrSvg(address)}<span>${escapeHtml(address)}</span></a>`).join("")
    : `<p class="notice">The server hasnâ€™t reported a local address yet. Restart the app, then refresh this page.</p>`}<p class="subtle">Connect the phone to the same Wi-Fi. ${addresses.length ? "If scanning doesnâ€™t work, type the address above into its browser." : "The server will show the address here after it restarts."}</p></section>`;
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  const response = await fetch(path, {
    ...options,
    headers: { ...headers, ...options.headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 403 && session?.role === "admin" && payload.error?.includes("Host controls")) {
    signOut(false);
  }
  if (!response.ok) {
    if (response.status === 401 && session) {
      signOut(false);
    }
    throw new Error(payload.error || "Something went wrong.");
  }
  return payload;
}

function setSession(nextSession) {
  session = nextSession;
  localStorage.setItem(sessionKey, JSON.stringify(session));
  startPolling();
}

function stopPolling() {
  if (pollingTimer) clearInterval(pollingTimer);
  pollingTimer = null;
}

function startPolling() {
  stopPolling();
  pollingTimer = setInterval(() => loadDashboard(true), refreshIntervalMs);
}

function noticeHtml() {
  if (!latestNotice) return "";
  const notice = `<div class="${latestNotice.kind}">${escapeHtml(latestNotice.message)}</div>`;
  latestNotice = null;
  return notice;
}

function signOut(sendRequest = true) {
  stopPolling();
  if (sendRequest && session?.token) {
    api("/api/logout", { method: "POST" }).catch(() => {});
  }
  session = null;
  localStorage.removeItem(sessionKey);
  renderLogin();
}

function renderLogin(error = "", values = {}) {
  stopPolling();
  const showAdminLogin = isAdminRoute;
  app.innerHTML = `
    <div class="login-layout">
      <section class="intro">
        <p class="eyebrow">A little holiday competition</p>
        <h1>Secret Santa<br>Auction</h1>
        <p class="intro-copy">A cozy little gift auction for your favorite people. ${showAdminLogin ? "Host controls" : "Join as a participant or open the host controls"}.</p>
      </section>
      <section class="card login-card">
        ${showAdminLogin ? `
          <form id="admin-login-form">
            <div class="field">
              <label for="admin-code">Admin access code</label>
              <input id="admin-code" name="code" type="password" autocomplete="current-password" autocapitalize="characters" spellcheck="false" required>
            </div>
            <button class="button full" type="submit">Open admin page</button>
            ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
          </form>` : `
          ${isLocalAdminAddress ? `<button class="button secondary full" type="button" id="host-controls">Open host controls</button>` : ""}
          <form id="login-form">
            <div class="field">
              <label for="login-name">Your name</label>
              <input id="login-name" name="name" autocomplete="username" maxlength="40" value="${escapeHtml(values.name || "")}" required>
            </div>
            <button class="button full" type="submit">Join as participant</button>
            ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
          </form>`}
      </section>
    </div>`;

  app.querySelector("#host-controls")?.addEventListener("click", async () => {
    setSession({ role: "admin" });
    await loadDashboard();
  });
  app.querySelector(showAdminLogin ? "#admin-login-form" : "#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const result = await api(showAdminLogin ? "/api/login/admin" : "/api/login/participant", {
        method: "POST",
        body: JSON.stringify(showAdminLogin ? { code: form.get("code") } : { name: form.get("name") }),
      });
      setSession({ token: result.token, role: result.role });
      await loadDashboard();
    } catch (loginError) {
      renderLogin(loginError.message, showAdminLogin ? {} : { name: form.get("name") });
    }
  });
}

function topbar(roleLabel) {
  return `
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">âœ¦</div>
        <h1>Secret Santa Auction</h1>
      </div>
      <div class="topbar-actions">
        <button class="button secondary small" type="button" id="header-mini-games">${currentView === "minigames" ? "Back to game" : "Mini games"}</button>
        ${roleLabel === "Admin" ? `<button class="button danger small" type="button" id="reset-game">Reset game</button>` : ""}
        <span class="subtle">${escapeHtml(roleLabel)}</span>
        <button class="button secondary small" type="button" id="sign-out">Sign out</button>
      </div>
    </header>`;
}

function wireSignOut() {
  document.querySelector("#sign-out")?.addEventListener("click", () => signOut());
  document.querySelector("#header-mini-games")?.addEventListener("click", () => {
    currentView = currentView === "minigames" ? "auction" : "minigames";
    selectedMiniGame = null;
    loadDashboard();
  });
}

function renderMiniGamesHub(mindGame, werewolf, letterJamGame, miniJeopardy) {
  const status = mindGame.status === "active"
    ? `Round ${mindGame.round} in progress · ${mindGame.lives} lives · ${mindGame.shurikens} shuriken`
    : mindGame.status === "lost"
      ? "Game over · group lost"
      : mindGame.status === "won"
        ? "Game over · all rounds cleared"
    : mindGame.round
      ? `Last played: Round ${mindGame.round}`
      : "Ready to start";
  const werewolfStatus = werewolf.status === "setup"
    ? "Set roles before play"
    : werewolf.status === "finished"
      ? `${werewolf.winner} won`
      : werewolf.status === "night"
        ? `Night ${werewolf.night}`
        : werewolf.status === "day"
          ? "Day vote"
          : "Hunter action";
  const letterJamStatus = letterJamGame.status === "active"
    ? `Round ${letterJamGame.round} · ${letterJamGame.placedCount}/${letterJamGame.requiredLength} letters placed`
    : letterJamGame.status === "complete"
      ? `Round ${letterJamGame.round} complete · ${letterJamGame.resultIsWord ? "valid word" : "not a dictionary word"}`
      : letterJamGame.round
        ? `Last played: Round ${letterJamGame.round}`
        : "Ready to start";
  const jeopardyStatus = miniJeopardy.phase === "active" ? `${miniJeopardy.remainingQuestionCount} clues remain` : "Choose categories and start";
  return `<main class="mini-games-hub"><section class="card mini-games-panel"><p class="eyebrow">Game library</p><h2>Mini games</h2><p class="muted">Choose a game to open it. More games can be added to this list.</p><div class="mini-game-list"><button class="mini-game-tile" type="button" data-open-mini-game="mind"><span class="mini-game-icon" aria-hidden="true">M</span><span class="mini-game-info"><strong>The Mind</strong><span>Play number cards in ascending order without talking.</span></span><span class="mini-game-status">${status}</span><span class="mini-game-arrow" aria-hidden="true">›</span></button><button class="mini-game-tile" type="button" data-open-mini-game="letterjam"><span class="mini-game-icon letterjam-game-icon" aria-hidden="true">L</span><span class="mini-game-info"><strong>Letter Jam</strong><span>Insert your letters into the shared word and see if it is in the dictionary.</span></span><span class="mini-game-status">${escapeHtml(letterJamStatus)}</span><span class="mini-game-arrow" aria-hidden="true">›</span></button><button class="mini-game-tile" type="button" data-open-mini-game="jeopardy"><span class="mini-game-icon jeopardy-game-icon" aria-hidden="true">J</span><span class="mini-game-info"><strong>Jeopardy</strong><span>Pick clues, buzz in, and earn points across five categories.</span></span><span class="mini-game-status">${escapeHtml(jeopardyStatus)}</span><span class="mini-game-arrow" aria-hidden="true">›</span></button><button class="mini-game-tile" type="button" data-open-mini-game="werewolf"><span class="mini-game-icon werewolf-game-icon" aria-hidden="true">W</span><span class="mini-game-info"><strong>Werewolf</strong><span>Hidden roles, night actions, and village votes.</span></span><span class="mini-game-status">${escapeHtml(werewolfStatus)}</span><span class="mini-game-arrow" aria-hidden="true">›</span></button></div></section></main>`;
}

function wireMiniGamesHub() {
  document.querySelectorAll("[data-open-mini-game]").forEach((button) => button.addEventListener("click", () => {
    selectedMiniGame = button.dataset.openMiniGame;
    loadDashboard();
  }));
}

function wireMiniGameNavigation() {
  document.querySelector("#mini-games-list")?.addEventListener("click", () => {
    selectedMiniGame = null;
    loadDashboard();
  });
}

function renderParticipantRow(participant, canDelete) {
  const ready = Boolean(participant.ready);
  return `
    <article class="participant-row" data-participant-id="${escapeHtml(participant.id)}">
      <div class="participant-name">
        <strong>${escapeHtml(participant.name)}</strong>
        <span class="readiness ${ready ? "ready" : "pending"}" data-ready-state>
          ${ready ? "Ready" : "Needs details"}
        </span>
        ${participant.isJeopardyHost ? `<span class="readiness ready">Jeopardy host</span>` : ""}
      </div>
      <details class="participant-details" data-details-id="${escapeHtml(participant.id)}" ${expandedParticipantDetails.has(participant.id) ? "open" : ""}>
        <summary>View details</summary>
        <div class="participant-detail-content">
          ${ready ? `
            <p><strong>Gift hint:</strong> ${escapeHtml(participant.giftHint)}</p>
            <p><strong>Person drawn:</strong> ${escapeHtml(participant.drawnName)}</p>
          ` : `<p class="subtle">This participant has not entered both details yet.</p>`}
        </div>
      </details>
      ${canDelete ? `
        <div class="participant-actions">
          <button class="button secondary small set-jeopardy-host" type="button" data-id="${escapeHtml(participant.id)}" data-is-host="${participant.isJeopardyHost ? "true" : "false"}">${participant.isJeopardyHost ? "Remove host" : "Make host"}</button>
          <button class="button danger small delete-participant" type="button" data-id="${escapeHtml(participant.id)}" data-name="${escapeHtml(participant.name)}">Delete</button>
        </div>
      ` : ""}
    </article>`;
}

function renderAdminAuction(auction, state) {
  if (!auction) {
    if (state.gameComplete) {
      return `
        <p class="success">Round 2 is complete. Everyone has a gift, and all auctions are finished.</p>
        <p class="muted">Use Reset game if you want to run the game again.</p>`;
    }
    const isFinalPair = state.nextAuctionKind === "final";
    const isSpinRound = state.canStartAuction && !isFinalPair;
    const finalGiftPreview = isFinalPair
      ? state.remainingGiftIds
        .map((giftId) => state.participants.find((participant) => participant.id === giftId))
        .filter(Boolean)
        .map((gift) => `
          <article class="auction-gift">
            <p class="gift-owner">Final gift</p>
            <h3>${escapeHtml(gift.name)}'s gift</h3>
            <p class="gift-hint">${escapeHtml(gift.giftHint)}</p>
          </article>`)
        .join("")
      : "";
    const buttonLabel = state.participants.length < 2
      ? "Add at least 2 participants"
      : state.incompleteProfileCount > 0
        ? "Waiting for gift details"
        : isFinalPair
          ? "Offer final two gifts"
          : "Spin & start auction";
    return `
      <p class="auction-status">${state.gamePhase === 2
        ? isFinalPair
          ? "Round 2 Â· The last two opened gifts will be offered together. New winners replace their Round 1 gifts."
          : "Round 2 Â· Spin to choose an opened gift; its Round 1 recipient is the auctioneer. A win replaces your Round 1 gift."
        : isFinalPair
          ? "The last two gifts will be offered together."
          : "Round 1 Â· Spin to choose which gift goes up first."}</p>
      ${state.incompleteProfileCount > 0
        ? `<p class="notice" data-profile-readiness>${state.incompleteProfileCount} participant${state.incompleteProfileCount === 1 ? " still needs" : "s still need"} to enter gift details before the auction can start.</p>`
        : ""}
      ${isSpinRound
        ? renderWheel(state.wheelCandidates, state.gamePhase)
        : isFinalPair
          ? `<p class="notice">No spin is needed. Both remaining gifts will be offered together.</p><div class="final-gift-preview">${finalGiftPreview}</div>`
          : ""}
      <button class="button full" id="start-auction" type="button" data-spin="${isSpinRound}" ${state.canStartAuction ? "" : "disabled"}>
        ${buttonLabel}
      </button>`;
  }
  const gifts = auction.gifts.map((gift) => {
    const highBid = auction.highBids.find((bid) => bid.giftId === gift.id);
    return `
      <div class="auction-gift ${highBid.bidderName ? "current-high-bid" : ""}">
        <p class="gift-owner">${auction.kind === "final"
          ? "Final gift"
          : auction.phase === 2
            ? `Opened gift Â· Round 1 recipient: ${escapeHtml(auction.auctioneerName || "")}`
            : "Gift on the block"}</p>
        <h3>${escapeHtml(gift.ownerName)}'s gift</h3>
        <p class="gift-hint">${escapeHtml(gift.hint)}</p>
        ${auction.kind === "final" && highBid.bonusParticipantName
          ? `<p class="bid-bonus">+$${highBid.bonusAmount} bidding advantage for ${escapeHtml(highBid.bonusParticipantName)} on this gift only.</p>`
          : ""}
        <div class="bid-info">
          ${highBid.bidderName
            ? `<span class="high-bid-highlight">Current high bid: <strong>$${highBid.amount}</strong> by <strong>${escapeHtml(highBid.bidderName)}</strong></span>`
            : `<span>Current high bid: <strong>$${highBid.amount}</strong></span>`}
          <span>Next bid: <strong>$${highBid.minimumNextBid}</strong></span>
        </div>
      </div>`;
  }).join("");
  const noBids = auction.highBids.every((bid) => bid.amount === 0);
  const waitingForAutoAward =
    auction.phase === 2 && auction.kind === "single" && noBids;
  const autoAwardSeconds = waitingForAutoAward && auction.autoAwardAt
    ? Math.max(0, Math.ceil((Date.parse(auction.autoAwardAt) - Date.now()) / 1000))
    : null;
  return `
    <p class="auction-status">${auction.kind === "final"
      ? `${auction.phase === 2 ? "Round 2 Â· " : ""}Final two gifts Â· both close together`
      : auction.phase === 2
        ? `Round 2 auctioneer: ${escapeHtml(auction.auctioneerName || "")} Â· they received this opened gift in Round 1.`
        : `Auctioneer: ${escapeHtml(auction.auctioneerName || auction.gifts[0].ownerName)} Â· their gift is on the block.`}</p>
    ${auction.bonusParticipantName
      ? `<p class="bid-bonus">+$${auction.bonusAmount} bidding advantage for ${escapeHtml(auction.bonusParticipantName)} on this gift. The amount above $${auction.bonusAmount} is deducted if they win.</p>`
      : ""}
    ${waitingForAutoAward
      ? `<p class="notice">If no one bids within 20 seconds, this gift will go to the auctioneer${autoAwardSeconds === null ? "" : ` in ${autoAwardSeconds} seconds`}.</p>`
      : ""}
    ${gifts}
    ${auction.kind === "final" ? `<p class="notice">The highest bid wins the exact gift it was placed on. The other remaining participant gets the other gift; losing bids are not charged.</p>` : ""}
    <button class="button bidding full" id="close-auction" type="button" ${noBids && (auction.phase === 1 || auction.kind === "single") ? "disabled" : ""}>Close bidding</button>
    <button class="button secondary full" id="cancel-auction" type="button">
      ${auction.kind === "final" ? "Cancel final round" : "Reset spin"}
    </button>`;
}

function renderAdmin(state) {
  if (wheelSpinning) return;
  if (currentView !== "minigames" && !state.gameStarted && document.activeElement?.closest("#add-participant")) {
    updateAdminReadiness(state);
    return;
  }
  if (currentView === "minigames" && selectedMiniGame === "werewolf" && document.activeElement?.closest("#werewolf-voice-select")) return;
  if (currentView === "minigames" && selectedMiniGame === "werewolf" && document.activeElement?.closest(".werewolf-role-count")) return;
  if (currentView === "minigames" && selectedMiniGame === "jeopardy" && document.activeElement?.closest("#jeopardy-editor-form")) return;
  const notice = noticeHtml();
  if (currentView === "minigames") {
    if (!selectedMiniGame) {
      app.innerHTML = `${topbar("Admin")}${notice}${renderMiniGamesHub(state.mindGame, state.werewolf, state.letterJamGame, state.miniJeopardy)}`;
      wireSignOut();
      wireMiniGamesHub();
      return;
    }
    if (selectedMiniGame === "werewolf") {
      app.innerHTML = `${topbar("Admin")}${notice}${renderWerewolfAdmin(state.werewolf, state.participants, state.aiVoiceConfigured)}`;
      wireSignOut();
      wireMiniGameNavigation();
      wireWerewolfActions(true, state.werewolf);
      return;
    }
    if (selectedMiniGame === "letterjam") {
      app.innerHTML = `${topbar("Admin")}${notice}${renderLetterJamGame(true, state.letterJamGame)}`;
      wireSignOut();
      wireMiniGameNavigation();
      wireLetterJamAdminActions(state.letterJamGame);
      return;
    }
    if (selectedMiniGame === "jeopardy") {
      if (state.miniJeopardy.setup) {
        app.innerHTML = `${topbar("Admin")}${notice}${renderMiniJeopardySetup(true, state.miniJeopardy)}`;
        wireSignOut();
        wireMiniJeopardySetup(state.miniJeopardy);
      } else {
        app.innerHTML = `${topbar("Admin")}${notice}${renderJeopardyIntermission(true, state.miniJeopardy, true)}`;
        wireSignOut();
        wireJeopardyAdminActions(state.miniJeopardy, true);
        wireMiniGameNavigation();
      }
      return;
    }
    app.innerHTML = `${topbar("Admin")}${notice}${renderMindGame(true, state.mindGame)}`;
    wireSignOut();
    wireMiniGameNavigation();
    document.querySelector("#mind-start-round")?.addEventListener("click", async (event) => {
      event.currentTarget.disabled = true;
      try {
        const result = await api("/api/admin/minigames/mind/start-round", { method: "POST" });
        latestNotice = { message: `The Mind round ${result.result.round} is ready.`, kind: "success" };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
    document.querySelector("#mind-reset-game")?.addEventListener("click", async (event) => {
      if (!window.confirm("Reset The Mind? This clears the current round, shared lives, shuriken, and played cards.")) return;
      event.currentTarget.disabled = true;
      try {
        await api("/api/admin/minigames/mind/reset", { method: "POST" });
        latestNotice = { message: "A new Mind game is ready. Deal round 1 when everyone is ready.", kind: "success" };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
    return;
  }
  if (state.jeopardyIntermission) {
    app.innerHTML = `
      ${topbar("Admin")}
      ${notice}
      ${renderJeopardyIntermission(true, state.jeopardy)}`;
    wireSignOut();
    wireJeopardyAdminActions(state.jeopardy);
    wireAdminActions();
    return;
  }
  if (addParticipantFormOpen === null) {
    addParticipantFormOpen = state.participants.length === 0;
  }
  const showAddParticipantForm = addParticipantFormOpen;
  const wheelReady =
    state.canStartAuction &&
    !state.activeAuction &&
    state.nextAuctionKind === "single" &&
    state.wheelCandidates.length > 0;
  const activeAuction = Boolean(state.activeAuction);
  const gameStarted = state.gameStarted;
  const participantList = state.participants.length
    ? state.participants
      .map((participant) => renderParticipantRow(participant, state.canAddParticipants))
      .join("")
    : `<p class="empty-state">Add your friends to start setting up the game.</p>`;
  const addParticipantForm = showAddParticipantForm ? `
    <form id="add-participant" class="participant-form">
      <div class="field"><label for="new-name">Participant name</label><input id="new-name" name="name" maxlength="40" required></div>
      <button class="button" type="submit">Create participant</button>
    </form>` : "";
  const participantControls = state.canAddParticipants ? `
    <button class="button secondary" id="toggle-add-participant" type="button" aria-expanded="${showAddParticipantForm}">
      ${showAddParticipantForm ? "Hide form" : "Add participant"}
    </button>
    ${addParticipantForm}` : "";
  const participantCard = gameStarted ? "" : `
    <section class="card">
      <div class="section-heading">
        <div><p class="eyebrow">The guest list</p><h2>Participants</h2></div>
        <span class="subtle">${state.canAddParticipants ? "Setup" : "Game in progress"}</span>
      </div>
      <p class="subtle host-help">Choose one Jeopardy host. They still take part in the gift auction but do not answer clues.</p>
      <div class="participant-list">${participantList}</div>
      ${participantControls}
    </section>`;
  app.innerHTML = `
    ${topbar("Admin")}
    ${notice}
    <div class="dashboard-grid ${wheelReady ? "wheel-ready" : ""} ${activeAuction ? "auction-active" : ""} ${gameStarted ? "game-focused" : ""}">
      ${participantCard}
      <div class="right-column">
        <section class="card auction-card">
          <p class="eyebrow">${state.gamePhase === 2 ? "Round 2 Â· opened gifts" : "Round 1 Â· game controls"}</p>
          <h2>${state.activeAuction ? "Current auction" : "Ready for a round?"}</h2>
          ${renderAdminAuction(state.activeAuction, state)}
        </section>
        ${state.canAddParticipants ? renderJoinQr(state.joinAddresses) : ""}
      </div>
    </div>`;
  wireSignOut();
  wireAdminActions();
}

function renderJeopardyQuestionEditor(categories) {
  return `<div class="jeopardy-editor-list">${categories.map((category) => `<fieldset class="jeopardy-edit-category" data-category-id="${escapeHtml(category.id)}"><legend>${category.name ? `Edit ${escapeHtml(category.name)}` : "New category"}</legend><div class="form-field"><label>Category name</label><input class="jeopardy-category-name" maxlength="48" value="${escapeHtml(category.name)}" required></div>${category.questions.map((question) => `<fieldset class="jeopardy-edit-question" data-value="${question.value}"><legend>${question.value} points</legend><label>Clue<textarea class="jeopardy-clue-input" maxlength="1200" required>${escapeHtml(question.clue)}</textarea></label><label>Answer<input class="jeopardy-answer-input" maxlength="240" value="${escapeHtml(question.answer || "")}" required></label><label>Bonus question (optional)<textarea class="jeopardy-bonus-clue-input" maxlength="600">${escapeHtml(question.bonusClue || "")}</textarea></label><label>Bonus answer (required if bonus question is set)<input class="jeopardy-bonus-answer-input" maxlength="240" value="${escapeHtml(question.bonusAnswer || "")}"></label><div class="jeopardy-media-fields"><label>Reveal media type<select class="jeopardy-media-type"><option value="">None</option><option value="image" ${question.media?.type === "image" ? "selected" : ""}>Image</option><option value="video" ${question.media?.type === "video" ? "selected" : ""}>Video</option><option value="audio" ${question.media?.type === "audio" ? "selected" : ""}>Sound</option></select></label><label>Media URL<input class="jeopardy-media-url" type="url" maxlength="1600" placeholder="Direct media URL or YouTube link" value="${escapeHtml(question.media?.url || "")}"></label></div></fieldset>`).join("")}</fieldset>`).join("")}</div>`;
}

function renderMiniJeopardySetup(isAdmin, jeopardy) {
  if (!isAdmin) return `<section class="card jeopardy-card"><div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / Jeopardy</span></div><p class="eyebrow">Mini games · Jeopardy</p><h2>Jeopardy</h2><p class="muted">The host is setting up the categories. The game will appear here when it starts.</p></section>`;
  if (miniJeopardySelection === null) miniJeopardySelection = [...jeopardy.selectedCategoryIds];
  const categoryEditor = jeopardyEditorOpen
    ? jeopardyEditingCategoryId
      ? `<form id="jeopardy-editor-form">${renderJeopardyQuestionEditor([jeopardyEditingCategoryDraft || jeopardy.categories.find((entry) => entry.id === jeopardyEditingCategoryId)])}<div class="jeopardy-editor-actions"><button class="button secondary" id="jeopardy-cancel-category" type="button">Back to categories</button><button class="button" type="submit">Save category</button></div></form>`
      : `<section class="jeopardy-editor-categories"><h3>Choose a category to edit</h3><div class="jeopardy-edit-category-list">${jeopardy.categories.map((category) => `<button class="button secondary" type="button" data-edit-jeopardy-category="${escapeHtml(category.id)}">${escapeHtml(category.name)}</button>`).join("")}</div><div class="jeopardy-editor-actions"><button class="button" id="jeopardy-add-category" type="button">Add a category</button><button class="button secondary" id="jeopardy-edit-close" type="button">Done editing</button></div></section>`
    : "";
  return `<main class="mini-games-hub"><section class="card mini-games-panel jeopardy-setup"><div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / Jeopardy</span></div><p class="eyebrow">Question setup</p><h2>Choose five categories</h2><p class="muted">Select five categories for this game. Edit one category at a time, add double-points follow-ups, and attach answer reveal media with a direct URL or YouTube link.</p>${jeopardyEditorOpen ? categoryEditor : `<div class="jeopardy-category-picker">${jeopardy.categories.map((category) => `<label><input type="checkbox" data-jeopardy-category="${escapeHtml(category.id)}" ${miniJeopardySelection.includes(category.id) ? "checked" : ""}><span>${escapeHtml(category.name)}</span><small>${category.questions.length} clues</small></label>`).join("")}</div><div class="jeopardy-setup-actions"><button class="button" id="jeopardy-start-mini" type="button" ${jeopardy.categories.length < 5 ? "disabled" : ""}>Start Jeopardy</button><button class="button secondary" id="jeopardy-edit-toggle" type="button">Edit questions</button></div>`}</section></main>`;
}

function youtubeEmbedMarkup(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    let videoId = "";
    if (host === "youtu.be") videoId = url.pathname.split("/").filter(Boolean)[0] || "";
    else if (["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com"].includes(host)) {
      videoId = url.searchParams.get("v") || url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || "";
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return `<iframe class="jeopardy-youtube-embed" src="https://www.youtube-nocookie.com/embed/${videoId}?rel=0&autoplay=1&playsinline=1" title="Jeopardy answer reveal" allow="autoplay; accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
    }
  } catch {}
  return "";
}

function renderJeopardyMedia(media) {
  if (!media?.url) return "";
  if (media.type === "image") return `<img class="jeopardy-reveal-media" src="${escapeHtml(media.url)}" alt="Jeopardy answer reveal">`;
  if (media.type === "video" || media.type === "audio") {
    const youtubeEmbed = youtubeEmbedMarkup(media.url);
    if (youtubeEmbed) return youtubeEmbed;
    if (media.type === "audio") return `<audio class="jeopardy-reveal-audio" src="${escapeHtml(media.url)}" controls></audio>`;
    return `<video class="jeopardy-reveal-media" src="${escapeHtml(media.url)}" controls autoplay playsinline></video>`;
  }
  return "";
}

function renderJeopardyIntermission(isAdmin, jeopardy, miniGame = false, hostControls = false) {
  const canControl = isAdmin || hostControls;
  const question = jeopardy?.activeQuestion;
  const answerReveal = jeopardy?.answerReveal;
  const bonusJudgementButtons = canControl && (jeopardy?.bonusAnswerOpen || jeopardy?.status === "bonus_clue")
    ? `<div class="jeopardy-judge bonus-judge"><p>Judge ${escapeHtml(jeopardy.responderName)}â€™s bonus answer:</p><button class="button" id="jeopardy-bonus-correct" type="button">Correct</button><button class="button danger" id="jeopardy-bonus-incorrect" type="button">Incorrect</button></div>`
    : "";
  const resultReveal = answerReveal ? `<section class="jeopardy-answer-reveal ${answerReveal.hostAwarded ? "host-award" : answerReveal.correct ? "correct" : "incorrect"}" aria-live="polite"><p class="eyebrow">${answerReveal.hostAwarded ? "No one answered · Host award" : answerReveal.correct ? "Correct answer" : "Answer revealed"}</p><h3>${escapeHtml(answerReveal.answer)}</h3><p>${answerReveal.hostAwarded ? `${escapeHtml(answerReveal.participantName)} received ${answerReveal.points} points (+$${answerReveal.points} to their balance).` : `${escapeHtml(answerReveal.participantName)} ${answerReveal.correct ? "earned" : "lost"} ${Math.abs(answerReveal.points)} points (${answerReveal.points >= 0 ? "+" : "−"}$${Math.abs(answerReveal.points)} to their balance).`}</p>${answerReveal.penaltyParticipantNames?.length ? `<p>${answerReveal.penaltyParticipantNames.map(escapeHtml).join(", ")} lost ${answerReveal.penaltyPoints} points for incorrect answers.</p>` : ""}${isAdmin ? renderJeopardyMedia(answerReveal.media) : ""}</section>` : "";
  const scoreTable = `<div class="jeopardy-scores"><h3>Scores</h3>${jeopardy?.scores.map((entry) => `<div class="jeopardy-score-row"><span>${escapeHtml(entry.name)}</span><strong>${entry.score}</strong></div>`).join("") || ""}</div>`;
  const board = `<div class="jeopardy-board" aria-label="Jeopardy question board">
    ${jeopardy?.categories.map((category) => `<div class="jeopardy-category">${escapeHtml(category.name)}</div>`).join("") || ""}
    ${[20, 40, 60, 80, 100].flatMap((value) => jeopardy?.categories.map((category) => {
      const tile = category.questions.find((entry) => entry.value === value);
      if (!tile) return "<div></div>";
      if (canControl) return `<button class="jeopardy-cell ${tile.used ? "used" : ""} ${tile.active ? "selected" : ""}" type="button" data-jeopardy-question="${escapeHtml(tile.id)}" ${tile.used || question ? "disabled" : ""}>${tile.used ? "✓" : `$${value}`}</button>`;
      return `<div class="jeopardy-cell ${tile.used ? "used" : ""} ${tile.active ? "selected" : ""}">${tile.used ? "✓" : `$${value}`}</div>`;
    }) || []).join("")}
  </div>`;
  const answerStatus = !question ? `<p class="muted">${canControl ? "Pick a question tile to show the clue to everyone." : "Wait for the Jeopardy host to pick a clue."}</p>` : `
    <section class="jeopardy-clue" aria-live="polite">
      <p class="eyebrow">${escapeHtml(question.categoryName)} Â· $${question.value}${question.hasBonus ? " Â· Double-points bonus available" : ""}</p>
      <h3>${escapeHtml(question.clue)}</h3>
      ${jeopardy.buzzedParticipantName
        ? `<p class="jeopardy-buzzer"><strong>${escapeHtml(jeopardy.buzzedParticipantName)}</strong> buzzed in first!</p>`
        : question.hasBonus && jeopardy.status === "bonus_ready"
          ? `<p class="notice">${escapeHtml(jeopardy.responderName)} got it right. Reveal their follow-up for a chance to double the points.</p>`
          : jeopardy.status === "bonus_clue"
            ? `<p class="notice">${escapeHtml(jeopardy.responderName)} answers this bonus directly. Buzzers are off. Revealing it returns the main clue points; the bonus is worth +${question.value * 2} if correct or −${question.value * 2} if incorrect.</p>`
            : `<p class="muted">${jeopardy.isHost ? "You are hosting this clue; the other participants can buzz in." : jeopardy.triedParticipantIds.length ? "That answer was incorrect. The remaining players can buzz in." : "Buzz in when you know the answer."}</p>`}
      ${canControl && jeopardy.status === "bonus_ready" ? `<button class="button full" id="jeopardy-reveal-bonus" type="button">Reveal bonus question</button>` : ""}
      ${canControl && jeopardy.status === "bonus_ready" ? `<button class="button secondary full" id="jeopardy-skip-bonus" type="button">Skip bonus and keep ${question.value} points</button>` : ""}
      ${bonusJudgementButtons}
      ${canControl && jeopardy.buzzedParticipantName ? `<div class="jeopardy-judge"><button class="button" type="button" data-jeopardy-judge="true">Correct</button><button class="button danger" type="button" data-jeopardy-judge="false">Incorrect</button></div>` : ""}
      ${canControl && !jeopardy.buzzedParticipantName && jeopardy.status !== "bonus_ready" && jeopardy.status !== "bonus_clue" ? `<button class="button secondary full" id="jeopardy-skip" type="button">Skip this clue</button>` : ""}
      ${!canControl && jeopardy.canBuzz ? `<button class="button jeopardy-buzz" id="jeopardy-buzz" type="button">BUZZ IN</button>` : ""}
    </section>`;
  return `
    <section class="card jeopardy-card">
      ${miniGame ? `<div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / Jeopardy</span></div>` : ""}
      <p class="eyebrow">${miniGame ? "Mini games · Jeopardy" : "Round 1 complete · Intermission"}</p>
      <h2>Jeopardy</h2>
      <p class="muted">${canControl ? `Pick a clue. The first participant to buzz will appear here.${jeopardy.hostName ? ` ${escapeHtml(jeopardy.hostName)} is hosting and receives unanswered points.` : ""}` : jeopardy.isHost ? "You are the Jeopardy host. You do not buzz in; unanswered points go to you." : "The first person to buzz in gets to answer."}</p>
      ${resultReveal}
      ${answerStatus}
      ${board}
      ${scoreTable}
      ${canControl ? `<p class="notice">${jeopardy.remainingQuestionCount} question${jeopardy.remainingQuestionCount === 1 ? "" : "s"} left.</p>${miniGame ? `<button class="button danger full" id="jeopardy-reset-mini" type="button">End Jeopardy and return to setup</button>` : `<button class="button full" id="continue-round-two" type="button" ${question ? "disabled" : ""}>Finish Jeopardy and continue to Round 2</button>${isAdmin ? `<button class="button danger full" id="jeopardy-reset-game" type="button">Reset game</button>` : ""}`}` : `<p class="notice">Correct answers add points to the balance; incorrect answers deduct points. Balances can go below zero.</p>`}
    </section>`;
}

function renderMindGame(isAdmin, mindGame, participant = null) {
  const playedCards = mindGame.playedCards || [];
  const latestPlay = [...playedCards].reverse().find((play) => play.kind !== "missed") || playedCards.at(-1);
  const animateLatest = isAdmin && latestPlay && latestPlay.id !== lastAnimatedMindPlayId;
  if (animateLatest) lastAnimatedMindPlayId = latestPlay.id;
  const statusText = mindGame.status === "active"
    ? `Round ${mindGame.round} is in progress. Play the lowest card you think is next.`
    : mindGame.status === "lost"
      ? "Game over. The group ran out of shared lives."
      : mindGame.status === "won"
        ? "All available rounds were cleared in ascending order. The group wins!"
    : mindGame.status === "complete"
      ? `Round ${mindGame.round} is complete. Deal the next round when everyone is ready.`
      : "Start a round to deal everyone their private number cards.";
  const roundAction = isAdmin && mindGame.canStartRound
    ? `<button class="button" id="mind-start-round" type="button">Deal round ${mindGame.round + 1}</button>`
    : isAdmin && mindGame.status === "active"
      ? `<p class="notice">The next round deals automatically after everyone plays all their cards in order.</p>`
      : isAdmin && ["lost", "won"].includes(mindGame.status)
        ? `<p class="notice">Reset the game to start a new Mind game.</p>`
      : isAdmin && mindGame.status !== "active"
        ? `<p class="notice">There are not enough unused numbers for another round. The number deck has ${mindGame.deckRemaining} cards left.</p>`
        : "";
  const newestCard = latestPlay
    ? `<article class="mind-reveal-card ${animateLatest ? "is-dealing" : ""}" aria-live="polite"><span class="eyebrow">${latestPlay.kind === "shuriken" ? "Shuriken card" : latestPlay.missedNumber ? "A lower card was waiting · 1 life lost" : "Last card played"}</span><strong>${latestPlay.number}</strong><span>${escapeHtml(latestPlay.participantName)}${latestPlay.missedNumber ? ` · ${latestPlay.missedNumber} was still waiting` : ""}</span></article>`
    : `<article class="mind-reveal-card mind-reveal-empty"><span class="eyebrow">${mindGame.status === "active" ? "Round is ready" : "The Mind"}</span><strong>—</strong><span>${mindGame.status === "active" ? "Waiting for the first card" : "Play number cards in ascending order"}</span></article>`;
  const progress = mindGame.cardsRemainingByParticipant?.map((entry) => `<div class="mind-progress-row"><span>${escapeHtml(entry.name)}</span><strong>${entry.count} left</strong></div>`).join("") || "";
  const playHistory = playedCards.length
    ? `<ol class="mind-play-history">${[...playedCards].reverse().map((play) => `<li class="${play.kind === "missed" ? "mind-missed" : ""}"><span class="mind-history-round">${play.kind === "shuriken" ? "Shuriken" : play.kind === "missed" ? "Discarded" : `Round ${play.round}`}</span><strong>${play.number}</strong><span>${escapeHtml(play.participantName)}${play.kind === "missed" ? ` · skipped when ${play.causedBy} was played` : play.missedNumber ? ` · life lost; ${play.missedNumber} was lower` : ""}</span></li>`).join("")}</ol>`
    : `<p class="empty-state">Played cards will appear here in order.</p>`;
  const hand = participant && ["active", "lost"].includes(mindGame.status)
    ? `<section class="card mind-hand-card"><p class="eyebrow">Your cards · Round ${mindGame.round}</p><h2>${mindGame.status === "lost" ? "The group lost" : "Choose a number"}</h2><p class="muted">${mindGame.status === "lost" ? "The game has ended. These are the cards you still had." : "Play the card you think is lowest. Your numbers stay private until you put a card down."}</p><div class="mind-hand">${(mindGame.hand || []).map((number) => mindGame.status === "active" ? `<button class="mind-hand-card-button" type="button" data-mind-card="${number}"><span>Number</span><strong>${number}</strong><span>Play card</span></button>` : `<div class="mind-hand-card-button mind-card-final"><span>Number</span><strong>${number}</strong><span>Game over</span></div>`).join("") || `<p class="success">You have no unplayed cards.</p>`}</div>${mindGame.status === "active" && mindGame.shurikens > 0 ? `<button class="button secondary mind-shuriken-button" id="use-mind-shuriken" type="button">Use shared shuriken · ${mindGame.shurikens} left</button>` : ""}</section>`
    : participant
      ? `<section class="card mind-hand-card"><p class="eyebrow">Your cards</p><h2>${mindGame.status === "lost" ? "The group lost" : mindGame.status === "won" ? "The group wins" : mindGame.status === "complete" ? "Round complete" : "Waiting for the next round"}</h2><p class="muted">${mindGame.status === "lost" ? "A number was played out of order, so the game has ended. Ask the admin to start a new game." : mindGame.status === "won" ? "The group cleared every available round in ascending order." : mindGame.status === "complete" ? "You played all your cards. The admin can deal the next round." : "Your numbers will appear here when the admin deals a round."}</p></section>`
      : "";
  return `<main class="mind-game-layout"><section class="card mind-game-card"><div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / The Mind</span>${isAdmin ? `<button class="button danger small" id="mind-reset-game" type="button">Reset game</button>` : ""}</div><div class="mind-game-heading"><div><p class="eyebrow">Mini games · The Mind</p><h2>The Mind</h2><p class="muted">${escapeHtml(statusText)}</p><p class="subtle">Numbers range from 1 to ${mindGame.maxNumber}. The range grows by 20 for each player above four; a dealt number is never reused during this game.</p></div>${roundAction}</div><div class="mind-resource-bar"><span>Shared lives <strong>${mindGame.lives}/${mindGame.maxLives}</strong></span><span>Shared shuriken <strong>${mindGame.shurikens}/${mindGame.maxShurikens}</strong></span></div>${mindGame.roundNotice ? `<p class="notice mind-round-notice" role="status">${escapeHtml(mindGame.roundNotice)}</p>` : ""}<div class="mind-admin-stage">${newestCard}<div class="mind-progress"><h3>Cards remaining</h3>${progress}</div></div><section class="mind-history-section"><p class="eyebrow">Cards played</p>${playHistory}</section></section>${hand}</main>`;
}

function renderLetterJamBoard(letterJamGame) {
  const slotCount = Math.max(letterJamGame.requiredLength || 0, letterJamGame.board.length);
  if (!slotCount) return `<div class="letter-jam-empty">The board is waiting for the first round.</div>`;
  return `<div class="letter-jam-board" aria-label="Letter Jam word board">${Array.from({ length: slotCount }, (_, index) => {
    const entry = letterJamGame.board.find((card) => card.slotIndex === index);
    return `<div class="letter-jam-slot ${entry ? "filled" : "empty"}">${entry ? `<strong>${escapeHtml(entry.letter.toUpperCase())}</strong>${entry.participantName ? `<small>${escapeHtml(entry.participantName)}</small>` : ""}` : `<span>?</span>`}</div>`;
  }).join("")}</div>`;
}

function renderLetterJamPositions(letterJamGame, selectedCard) {
  if (!selectedCard) return `<p class="subtle">Choose a letter card first to pick where it goes.</p>`;
  const { board } = letterJamGame;
  const positionCount = board.length === 0 ? letterJamGame.requiredLength : board.length + 1;
  const positions = Array.from({ length: positionCount }, (_, position) => {
    const targetSlot = board.length === 0
      ? position
      : position === 0
        ? board[0].slotIndex - 1
        : position === board.length
          ? board.at(-1).slotIndex + 1
          : board[position].slotIndex;
    const needsShift = board.length > 0 && (targetSlot < 0 || targetSlot >= letterJamGame.requiredLength);
    const destination = needsShift
      ? `shift letters ${position === 0 ? "right" : "left"} to make room`
      : `box ${targetSlot + 1}`;
    const label = board.length === 0
      ? `Place in box ${position + 1}`
      : position === 0
        ? `Before ${board[0].letter.toUpperCase()} · ${destination}`
        : position === board.length
          ? `After ${board.at(-1).letter.toUpperCase()} · ${destination}`
          : `Between ${board[position - 1].letter.toUpperCase()} and ${board[position].letter.toUpperCase()} · ${destination}`;
    return `<button class="button secondary letter-jam-position" type="button" data-letterjam-position="${position}" ${letterJamSubmitting ? "disabled" : ""}>${escapeHtml(label)}</button>`;
  }).join("");
  return `<div class="letter-jam-positions"><p class="eyebrow">Where should ${escapeHtml(selectedCard.letter.toUpperCase())} go?</p>${positions}</div>`;
}

function renderLetterJamGame(isAdmin, letterJamGame, participant = null) {
  const nextRound = letterJamGame.round + 1;
  const participantCount = letterJamGame.participants.length;
  const nextLength = participantCount + nextRound - 1;
  const isComplete = letterJamGame.status === "complete";
  const statusText = letterJamGame.status === "active"
    ? `Round ${letterJamGame.round} · ${letterJamGame.placedCount} of ${letterJamGame.requiredLength} letters played`
    : letterJamGame.status === "hinting"
      ? `Round ${letterJamGame.round} · collecting hints (${letterJamGame.hintCount}/${letterJamGame.hintTarget})`
    : isComplete
      ? `Round ${letterJamGame.round} complete`
      : letterJamGame.round
        ? `Round ${letterJamGame.round} finished · ready for Round ${nextRound}`
        : "Ready to start";
  const result = isComplete
    ? `<section class="letter-jam-result ${letterJamGame.resultIsWord ? "correct" : "incorrect"}"><p class="eyebrow">${letterJamGame.resultIsWord ? "Dictionary word" : "Not found in the dictionary"}</p><h3>${escapeHtml(letterJamGame.resultWord.toUpperCase())}</h3><p>${letterJamGame.resultIsWord ? "The letters formed a valid English word." : "The completed letters did not form a dictionary word."}</p></section>`
    : "";
  const hintList = letterJamGame.hints?.length
    ? `<section class="letter-jam-hints"><h3>Player hints</h3>${letterJamGame.hints.map((entry) => `<p><strong>${escapeHtml(entry.participantName)}:</strong> ${escapeHtml(entry.hint)}</p>`).join("")}</section>`
    : "";
  const adminControls = isAdmin
    ? letterJamGame.status === "hinting"
      ? `<div class="letter-jam-deal-controls"><p class="muted">Hints submitted: ${letterJamGame.hintCount}/${letterJamGame.hintTarget}. Start the round when everyone has sent a hint.</p><button class="button" id="letter-jam-begin-round" type="button" ${letterJamGame.hintCount < letterJamGame.hintTarget ? "disabled" : ""}>Start Round ${letterJamGame.round}</button></div>`
      : `<div class="letter-jam-deal-controls"><p class="muted">A random ${nextLength}-letter dictionary word will be chosen for Round ${nextRound}; players see their letters and submit hints before play begins.</p><button class="button" id="letter-jam-deal-round" type="button" ${letterJamGame.status === "active" || participantCount < 2 || letterJamDealing ? "disabled" : ""}>${letterJamDealing ? "Choosing a random word…" : `Deal letters · Round ${nextRound}`}</button></div>`
    : "";
  let hand = "";
  if (!isAdmin) {
    const cards = letterJamGame.hand || [];
    if (selectedLetterJamCardId && !cards.some((card) => card.id === selectedLetterJamCardId)) selectedLetterJamCardId = null;
    const selectedCard = cards.find((card) => card.id === selectedLetterJamCardId);
    hand = letterJamGame.status === "hinting"
      ? `<section class="card letter-jam-hand"><p class="eyebrow">Your letters · Round ${letterJamGame.round}</p><h3>${letterJamGame.ownHint ? "Hint submitted" : "Write one hint for your letters"}</h3><div class="letter-jam-cards">${cards.map((card) => `<div class="letter-jam-card"><span>Your letter</span><strong>${escapeHtml(card.letter.toUpperCase())}</strong></div>`).join("")}</div>${letterJamGame.ownHint ? `<p class="success" role="status">Your one hint is locked for this round.</p>` : `<form class="letter-jam-hint-form"><label for="letter-jam-hint">Your hint</label><textarea id="letter-jam-hint" name="hint" maxlength="160" required placeholder="Give the other players a hint about your letter or letters"></textarea><button class="button" type="submit" ${letterJamHintSubmitting ? "disabled" : ""}>Submit hint</button></form>`}</section>`
      : letterJamGame.status === "active"
      ? `<section class="card letter-jam-hand"><p class="eyebrow">Your letters · Round ${letterJamGame.round}</p><h3>Choose a card to play</h3><p class="muted">You may place it anywhere in the current order, between two letters or at either end. Existing letters shift to make room.</p><div class="letter-jam-cards">${cards.map((card) => `<button class="letter-jam-card ${card.id === selectedLetterJamCardId ? "selected" : ""}" type="button" data-letterjam-card="${escapeHtml(card.id)}"><span>Your letter</span><strong>${escapeHtml(card.letter.toUpperCase())}</strong><span>Choose position</span></button>`).join("") || `<p class="success">You have played all your letters.</p>`}</div>${renderLetterJamPositions(letterJamGame, selectedCard)}</section>`
      : letterJamGame.status === "waiting"
        ? `<section class="card letter-jam-hand"><p class="eyebrow">Your letters</p><h3>Waiting for the host</h3><p class="muted">The host will choose a secret word and deal your letters.</p></section>`
        : `<section class="card letter-jam-hand"><p class="eyebrow">Round ${letterJamGame.round}</p><h3>Round complete</h3><p class="muted">The host will deal the next word when ready.</p></section>`;
  }
  return `<main class="letter-jam-layout"><section class="card letter-jam-stage"><div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / Letter Jam</span>${isAdmin ? `<button class="button danger small" id="letter-jam-reset" type="button">Reset game</button>` : ""}</div><p class="eyebrow">Mini games · Letter Jam · ${escapeHtml(statusText)}</p><h2>Build the word</h2><p class="muted">Each new letter goes between or beside letters already played. Letters shift to make room and can never be replaced. The answer stays hidden until the board is full.</p><div class="letter-jam-board-wrap"><p class="eyebrow">${letterJamGame.status === "active" ? `Round ${letterJamGame.round} · ${letterJamGame.placedCount}/${letterJamGame.requiredLength} letters` : "Word board"}</p>${renderLetterJamBoard(letterJamGame)}</div>${hintList}${result}${isAdmin ? `<section class="letter-jam-admin-progress"><h3>${letterJamGame.status === "hinting" ? "Hints submitted" : "Letters left to play"}</h3>${letterJamGame.participants.map((entry) => `<div class="mind-progress-row"><span>${escapeHtml(entry.name)}</span><strong>${letterJamGame.status === "hinting" ? (letterJamGame.hints?.some((hint) => hint.participantId === entry.id) ? "Ready" : "Waiting") : entry.cardsRemaining}</strong></div>`).join("")}</section>` : ""}${adminControls}</section>${hand}</main>`;
}

function wireLetterJamAdminActions(letterJamGame) {
  document.querySelector("#letter-jam-begin-round")?.addEventListener("click", async (event) => {
    try {
      event.currentTarget.disabled = true;
      await api("/api/admin/minigames/letter-jam/begin-round", { method: "POST" });
      latestNotice = { message: `Letter Jam round ${letterJamGame.round} has started.`, kind: "success" };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });
  document.querySelector("#letter-jam-deal-round")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (letterJamDealing) return;
    letterJamDealing = true;
    button.disabled = true;
    try {
      const result = await api("/api/admin/minigames/letter-jam/start-round", {
        method: "POST",
      });
      latestNotice = { message: `A random ${result.result.requiredLength}-letter word is dealt for Round ${result.result.round}.`, kind: "success" };
      letterJamDealing = false;
      await loadDashboard();
    } catch (error) {
      letterJamDealing = false;
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });
  document.querySelector("#letter-jam-reset")?.addEventListener("click", async (event) => {
    if (!window.confirm("Reset Letter Jam? This clears the current round and all played letters.")) return;
    event.currentTarget.disabled = true;
    try {
      await api("/api/admin/minigames/letter-jam/reset", { method: "POST" });
      selectedLetterJamCardId = null;
      latestNotice = { message: "Letter Jam is reset and ready for Round 1.", kind: "success" };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });
}

function wireLetterJamPlayerActions(letterJamGame) {
  document.querySelector(".letter-jam-hint-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (letterJamHintSubmitting) return;
    const form = event.currentTarget;
    const hand = form.closest(".letter-jam-hand");
    const hint = new FormData(form).get("hint");
    if (typeof hint !== "string" || !hint.trim()) return;
    letterJamHintSubmitting = true;
    form.replaceWith(Object.assign(document.createElement("p"), {
      className: "success",
      role: "status",
      textContent: "Submitting your one hint…",
    }));
    try {
      await api("/api/player/minigames/letter-jam/hint", {
        method: "POST",
        body: JSON.stringify({ hint }),
      });
      latestNotice = { message: "Your letter hint was submitted.", kind: "success" };
      letterJamHintSubmitting = false;
      await loadDashboard();
    } catch (error) {
      letterJamHintSubmitting = false;
      latestNotice = { message: error.message, kind: "error" };
      if (hand && document.body.contains(hand)) {
        const message = hand.querySelector('[role="status"]');
        if (message) message.remove();
      }
      await loadDashboard();
    }
  });
  document.querySelectorAll("[data-letterjam-card]").forEach((button) => button.addEventListener("click", () => {
    selectedLetterJamCardId = button.dataset.letterjamCard;
    loadDashboard();
  }));
  document.querySelectorAll("[data-letterjam-position]").forEach((button) => button.addEventListener("click", async (event) => {
    const positionButton = event.currentTarget;
    if (!selectedLetterJamCardId || letterJamSubmitting) return;
    letterJamSubmitting = true;
    positionButton.disabled = true;
    try {
      const result = await api("/api/player/minigames/letter-jam/play", {
        method: "POST",
        body: JSON.stringify({ cardId: selectedLetterJamCardId, position: Number(positionButton.dataset.letterjamPosition) }),
      });
      selectedLetterJamCardId = null;
      letterJamSubmitting = false;
      latestNotice = {
        message: result.result.completed
          ? result.result.isWord
            ? `The letters formed ${result.result.word.toUpperCase()}, a valid dictionary word!`
            : `${result.result.word.toUpperCase()} was not found in the dictionary.`
          : `${result.result.participantName} played ${result.result.letter.toUpperCase()}. The word is still hidden.`,
        kind: result.result.completed ? (result.result.isWord ? "success" : "notice") : "success",
      };
      await loadDashboard();
    } catch (error) {
      letterJamSubmitting = false;
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  }));
}

function renderWerewolfRoleSelect(name, label, targets, id = "") {
  return `<label class="field" for="${escapeHtml(id || name)}">${escapeHtml(label)}<select id="${escapeHtml(id || name)}" name="${escapeHtml(name)}" required><option value="">Choose a player</option>${targets.map((target) => `<option value="${escapeHtml(target.id)}">${escapeHtml(target.name)}</option>`).join("")}</select></label>`;
}

function renderWerewolfSetup(werewolf, participants) {
  const roles = werewolf.roleList || [];
  const counts = werewolf.roleCounts || {};
  const inputs = roles.map((role) => {
    const count = counts[role.id] || 0;
    const max = Math.max(0, werewolf.requiredRoleCount - werewolf.selectedRoleCount + count);
    return `<div class="werewolf-role-row"><div class="werewolf-role-copy"><strong>${escapeHtml(role.name)}</strong><span>${escapeHtml(role.description)}</span></div><label class="werewolf-count-label" for="role-count-${escapeHtml(role.id)}">Cards</label><input class="werewolf-role-count" id="role-count-${escapeHtml(role.id)}" data-role-id="${escapeHtml(role.id)}" type="number" min="0" max="${max}" step="1" value="${count}"></div>`;
  }).join("");
  const exact = werewolf.selectedRoleCount === werewolf.requiredRoleCount;
  return `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Mini games · Werewolf setup</p><h2>Choose the roles</h2><p class="muted">There are ${participants.length} participants, so select exactly ${werewolf.requiredRoleCount} role cards. Three cards will be placed face down in the center; the other cards are dealt one to each player.</p><div class="werewolf-setup-summary"><strong>${werewolf.selectedRoleCount} / ${werewolf.requiredRoleCount} cards selected</strong><span>${exact ? "Ready to deal" : `${werewolf.rolesRemainingToSelect} more card${werewolf.rolesRemainingToSelect === 1 ? "" : "s"} needed`}</span><div class="werewolf-center-cards" aria-label="Three face-down center cards"><span>?</span><span>?</span><span>?</span></div><small>3 face-down center cards</small></div><div class="werewolf-role-list">${inputs}</div><button class="button full" id="werewolf-start" type="button" ${exact && participants.length >= 3 ? "" : "disabled"}>Shuffle and deal roles</button></section></main>`;
}

function renderWerewolfNightAction(werewolf) {
  const you = werewolf.you;
  if (!you?.prompt) return you?.stepMessage ? `<p class="notice">${escapeHtml(you.stepMessage)}</p>` : "";
  const privateMessage = you.stepMessage ? `<p class="notice">${escapeHtml(you.stepMessage)}</p>` : "";
  if (you.actionSubmitted) return `${privateMessage}<p class="success">Your ${escapeHtml(you.prompt.type)} action is submitted. The role advances when the 5 second window ends.</p>`;
  const prompt = you.prompt;
  let fields = "";
  if (prompt.type === "swap-two") {
    fields = `${renderWerewolfRoleSelect("firstId", "First player", prompt.targets, "werewolf-first-target")}${renderWerewolfRoleSelect("secondId", "Second player", prompt.targets, "werewolf-second-target")}`;
  } else if (prompt.type === "seer") {
    const targets = [
      ...prompt.targets.map((target) => ({ id: `player:${target.id}`, name: `${target.name}'s card` })),
      ...prompt.centerCards.map((index) => ({ id: `center:${index}`, name: `Center card ${index + 1}` })),
    ];
    fields = renderWerewolfRoleSelect("seerTarget", "Card to inspect", targets, "werewolf-seer-target");
  } else {
    fields = renderWerewolfRoleSelect("targetId", "Choose a player", prompt.targets, "werewolf-target");
    if (prompt.type === "vampire") fields += `<label class="field" for="werewolf-vampire-mode">Action<select id="werewolf-vampire-mode" name="mode"><option value="bite">Bite (turn after two nights)</option><option value="kill">Kill tonight</option></select></label>`;
  }
  return `${privateMessage}<form class="werewolf-form" id="werewolf-action-form" data-action-type="${escapeHtml(prompt.type)}"><p class="notice">${escapeHtml(prompt.message)}</p><div class="werewolf-form-fields">${fields}</div><button class="button full" type="submit">Submit night action</button></form>`;
}

function renderWerewolfPublicLog(werewolf) {
  return `<section class="werewolf-log"><h3>Public announcements</h3>${werewolf.publicLog?.length ? `<ul>${werewolf.publicLog.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("")}</ul>` : `<p class="muted">Game announcements will appear here.</p>`}</section>`;
}

const werewolfNarrationLines = {
  doppelganger: "Doppelganger, wake up and choose a player whose role you will copy. You have five seconds to act after this narration.",
  knight: "Knight, wake up and choose one player to protect tonight. You have five seconds to act after this narration.",
  werewolf: "Werewolves, wake up, recognize each other, and choose a player to attack. You have five seconds to act after this narration.",
  henchman: "Henchman, wake up and learn who the Werewolves are. Then close your eyes.",
  vampire: "Vampire, wake up and choose a player to bite or kill. You have five seconds to act after this narration.",
  seer: "Seer, wake up and inspect one player's card or one center card. You have five seconds to act after this narration.",
  mason: "Masons, wake up and recognize each other. Then close your eyes.",
  couple: "Couple, wake up and recognize your partner. Then close your eyes.",
  troublemaker: "Troublemaker, wake up and choose two other players to swap. You have five seconds to act after this narration.",
  robber: "Robber, wake up, choose a player, and exchange roles. You have five seconds to act after this narration.",
};

function getWerewolfVoices() {
  return window.speechSynthesis?.getVoices().filter((voice) => /^en(-|_)/i.test(voice.lang)) || [];
}

function werewolfVoiceKey(voice) {
  return `${voice.name}::${voice.lang}`;
}

function renderWerewolfVoicePicker() {
  if (!window.speechSynthesis) return `<p class="notice">Narration is unavailable because this browser does not provide speech voices.</p>`;
  const voices = getWerewolfVoices();
  return `<p class="success">Browser narrator · no AI service or quota required</p><label class="field werewolf-voice-picker" for="werewolf-voice-select">Narrator voice<select id="werewolf-voice-select"><option value="">Default voice</option>${voices.map((voice) => {
    const key = werewolfVoiceKey(voice);
    return `<option value="${escapeHtml(key)}" ${werewolfVoicePreference === key ? "selected" : ""}>${escapeHtml(voice.name)} · ${escapeHtml(voice.lang)}${voice.default ? " · default" : ""}</option>`;
  }).join("")}</select></label>`;
}

function updateWerewolfTranscriptOverlay() {
  let overlay = document.querySelector("#werewolf-narration-overlay");
  if (!werewolfTranscriptState) {
    overlay?.remove();
    return;
  }
  if (!overlay) {
    document.body.insertAdjacentHTML("beforeend", `<section class="werewolf-narration-overlay" id="werewolf-narration-overlay" role="status" aria-live="polite" aria-atomic="true"><div class="werewolf-narration-content"><p class="eyebrow">Werewolf narrator</p><p class="werewolf-narration-label"></p><h1 class="werewolf-narration-words"></h1><p class="werewolf-narration-status"></p><button class="button secondary werewolf-audio-enable" id="werewolf-transcript-enable-audio" type="button">Enable narrator audio</button><button class="button secondary werewolf-transcript-retry" id="werewolf-transcript-retry" type="button">Retry narration</button><button class="button secondary werewolf-transcript-toggle" id="werewolf-transcript-toggle" type="button">Mute voice narration</button></div></section>`);
    overlay = document.querySelector("#werewolf-narration-overlay");
  }
  const state = werewolfTranscriptState;
  const current = state.wordIndex;
  overlay.querySelector(".werewolf-narration-label").textContent = state.label;
  overlay.querySelector(".werewolf-narration-status").textContent = state.status;
  const toggle = overlay.querySelector("#werewolf-transcript-toggle");
  toggle.textContent = werewolfNarrationEnabled ? "Mute voice narration" : "Turn on voice narration";
  const enableAudio = overlay.querySelector("#werewolf-transcript-enable-audio");
  enableAudio.hidden = werewolfAudioUnlocked;
  enableAudio.onclick = unlockWerewolfAudio;
  const retry = overlay.querySelector("#werewolf-transcript-retry");
  retry.hidden = !state.failed;
  retry.onclick = retryWerewolfNarration;
  overlay.querySelector(".werewolf-narration-words").innerHTML = state.words.map((word, index) => {
    const wordState = index < current ? "spoken" : index === current ? "current" : "upcoming";
    return `<span class="werewolf-transcript-word ${wordState}">${escapeHtml(word)}</span>`;
  }).join(" ");
}

function beginWerewolfTranscript(text, label) {
  if (werewolfTranscriptHideTimer) clearTimeout(werewolfTranscriptHideTimer);
  werewolfTranscriptHideTimer = null;
  werewolfTranscriptState = {
    label,
    words: text.match(/\S+/g) || [],
    wordIndex: -1,
    status: "Preparing narration…",
  };
  updateWerewolfTranscriptOverlay();
}

function setWerewolfTranscriptProgress(wordIndex, status = "Speaking…") {
  if (!werewolfTranscriptState) return;
  werewolfTranscriptState.wordIndex = Math.max(-1, Math.min(werewolfTranscriptState.words.length - 1, wordIndex));
  werewolfTranscriptState.status = status;
  updateWerewolfTranscriptOverlay();
}

function finishWerewolfTranscript() {
  if (!werewolfTranscriptState) return;
  if (werewolfTranscriptState.failed) return;
  werewolfTranscriptState.wordIndex = werewolfTranscriptState.words.length - 1;
  werewolfTranscriptState.status = "Narration complete";
  updateWerewolfTranscriptOverlay();
  werewolfTranscriptHideTimer = setTimeout(() => {
    werewolfTranscriptState = null;
    werewolfTranscriptHideTimer = null;
    updateWerewolfTranscriptOverlay();
  }, 700);
}

function showWerewolfNarrationError(error) {
  if (!werewolfTranscriptState) return;
  if (werewolfTranscriptHideTimer) clearTimeout(werewolfTranscriptHideTimer);
  werewolfTranscriptHideTimer = null;
  werewolfTranscriptState.failed = true;
  werewolfTranscriptState.status = `Narration failed: ${error.message}. Click Retry narration.`;
  updateWerewolfTranscriptOverlay();
}

function retryWerewolfNarration() {
  if (werewolfCurrentStep) {
    werewolfTranscriptState = null;
    updateWerewolfTranscriptOverlay();
    startWerewolfNarration(werewolfCurrentStep);
  }
}

function stopWerewolfAudio() {
  werewolfNarrationController?.abort();
  werewolfNarrationController = null;
  werewolfAudioCleanup?.();
  werewolfAudioCleanup = null;
  try { werewolfAudioSource?.stop(); } catch {}
  werewolfAudioSource = null;
}

function unlockWerewolfAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      window.speechSynthesis?.resume?.();
      werewolfAudioUnlocked = Boolean(window.speechSynthesis);
      werewolfAudioUnlockWaiters.splice(0).forEach((resolve) => resolve(werewolfAudioUnlocked));
      updateWerewolfTranscriptOverlay();
      return Promise.resolve(werewolfAudioUnlocked);
    }
    if (!werewolfAudioContext) werewolfAudioContext = new AudioContextClass();
    const resumed = werewolfAudioContext.state === "running" ? Promise.resolve() : werewolfAudioContext.resume();
    return resumed.then(() => {
      const buffer = werewolfAudioContext.createBuffer(1, 1, werewolfAudioContext.sampleRate);
      const source = werewolfAudioContext.createBufferSource();
      const gain = werewolfAudioContext.createGain();
      gain.gain.value = 0;
      source.buffer = buffer;
      source.connect(gain).connect(werewolfAudioContext.destination);
      source.start();
      werewolfAudioUnlocked = werewolfAudioContext.state === "running";
      window.speechSynthesis?.resume?.();
      werewolfAudioUnlockWaiters.splice(0).forEach((resolve) => resolve(werewolfAudioUnlocked));
      updateWerewolfTranscriptOverlay();
      return werewolfAudioUnlocked;
    }).catch(() => {
      latestNotice = { message: "Click Enable narrator audio on the host screen to allow Werewolf narration.", kind: "notice" };
      return false;
    });
  } catch {
    return Promise.resolve(false);
  }
}

function waitForWerewolfAudioUnlock() {
  if (werewolfAudioUnlocked) return Promise.resolve(true);
  return new Promise((resolve) => werewolfAudioUnlockWaiters.push(resolve));
}

function speakLocalWerewolfLine(text, style) {
  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") return Promise.resolve();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = style === "dramatic" ? 0.82 : 0.92;
  utterance.pitch = style === "dramatic" ? 0.82 : 1;
  const voices = getWerewolfVoices();
  const selectedVoice = voices.find((voice) => werewolfVoiceKey(voice) === werewolfVoicePreference) || voices.find((voice) => voice.default) || voices[0];
  if (selectedVoice) utterance.voice = selectedVoice;
  return new Promise((resolve) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.cancel();
      resolve();
    }, Math.max(15_000, text.split(/\s+/).length * 1_000));
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    utterance.onstart = () => setWerewolfTranscriptProgress(0, `Speaking · ${selectedVoice?.name || "browser voice"}`);
    utterance.onboundary = (event) => {
      if (event.name && event.name !== "word") return;
      const precedingText = text.slice(0, event.charIndex).trim();
      const wordIndex = precedingText ? precedingText.split(/\s+/).length : 0;
      setWerewolfTranscriptProgress(wordIndex, `Speaking · ${selectedVoice?.name || "browser voice"}`);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  });
}

async function speakWerewolfLine(text, style = "calm", label = "Werewolf narration") {
  if (!werewolfNarrationEnabled) return;
  beginWerewolfTranscript(text, label);
  try {
    if (!werewolfAudioUnlocked) {
      setWerewolfTranscriptProgress(-1, "Click Enable narrator audio on the host screen to start narration.");
      const unlocked = await waitForWerewolfAudioUnlock();
      if (!unlocked || !werewolfNarrationEnabled) return;
    }
    setWerewolfTranscriptProgress(-1, "Starting browser voice…");
    if (werewolfNarrationEnabled) await speakLocalWerewolfLine(text, style);
  } catch (error) {
    showWerewolfNarrationError(error);
    throw error;
  } finally {
    finishWerewolfTranscript();
  }
}

function werewolfDiscussionTimeText(endsAt) {
  if (!endsAt) return "00:00";
  const seconds = Math.max(0, Math.ceil((Date.parse(endsAt || "") - Date.now()) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function wireWerewolfDiscussionCountdown(werewolf, isHost) {
  if (!isHost) {
    if (werewolfDiscussionInterval) clearInterval(werewolfDiscussionInterval);
    werewolfDiscussionInterval = null;
    return;
  }
  if (werewolf.status === "finished") {
    if (werewolfDiscussionInterval) clearInterval(werewolfDiscussionInterval);
    werewolfDiscussionInterval = null;
    werewolfDiscussionEndKey = null;
    werewolfDiscussionAnnouncementKey = null;
    const finishKey = `${werewolf.night}:${werewolf.winner}:${werewolf.deaths?.map((death) => death.participantId).join(",") || "won"}`;
    if (werewolfFinishAnnouncementKey !== finishKey) {
      werewolfFinishAnnouncementKey = finishKey;
      const ending = [
        werewolf.hunterNarration,
        werewolf.nightFinishedGame ? werewolf.nightNarration : "",
        werewolf.winNarration,
      ].filter(Boolean).join(" ") || werewolf.outcome || `${werewolf.winner} wins.`;
      speakWerewolfLine(ending, "calm", "Game result");
    }
    return;
  }
  if (werewolf.status === "setup") werewolfFinishAnnouncementKey = null;
  if (werewolf.status !== "day") {
    if (werewolfDiscussionInterval) clearInterval(werewolfDiscussionInterval);
    werewolfDiscussionInterval = null;
    werewolfDiscussionEndKey = null;
    werewolfDiscussionAnnouncementKey = null;
    return;
  }
  const endKey = `${werewolf.night}:${werewolf.discussionEndsAt || "pending"}`;
  if (werewolfDiscussionEndKey !== endKey) {
    if (werewolfDiscussionInterval) clearInterval(werewolfDiscussionInterval);
    werewolfDiscussionEndKey = endKey;
    werewolfDiscussionInterval = setInterval(() => {
      const label = document.querySelector("#werewolf-discussion-countdown");
      if (label) label.textContent = werewolf.discussionEndsAt
        ? `Discussion time remaining: ${werewolfDiscussionTimeText(werewolf.discussionEndsAt)}`
        : "Narrating the night’s outcome…";
    }, 250);
  }

  const announcementKey = String(werewolf.night);
  if (werewolfDiscussionAnnouncementKey !== announcementKey) {
    werewolfDiscussionAnnouncementKey = announcementKey;
    const outcome = werewolf.nightNarration || werewolf.publicLog?.at(-1) || `Night ${werewolf.night}: the night is over.`;
    speakWerewolfLine(
      `${outcome} Morning has come. You have two minutes to discuss and vote. If anyone has not voted when time runs out, the vote will be skipped.`,
      "calm",
      `Night ${werewolf.night} · Morning announcement`,
    ).then(async () => {
      try {
        await api("/api/admin/minigames/werewolf/discussion/start", { method: "POST", body: "{}" });
        await loadDashboard();
      } catch (error) {
        werewolfDiscussionAnnouncementKey = null;
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
  }
  const label = document.querySelector("#werewolf-discussion-countdown");
  if (label) label.textContent = werewolf.discussionEndsAt
    ? `Discussion time remaining: ${werewolfDiscussionTimeText(werewolf.discussionEndsAt)}`
    : "Narrating the night’s outcome…";
}

function clearWerewolfAutomationTimers() {
  if (werewolfAdvanceTimer) clearTimeout(werewolfAdvanceTimer);
  if (werewolfCountdownInterval) clearInterval(werewolfCountdownInterval);
  werewolfAdvanceTimer = null;
  werewolfCountdownInterval = null;
  werewolfAdvanceAt = 0;
}

function updateWerewolfCountdown() {
  const label = document.querySelector("#werewolf-countdown");
  if (!label) return;
  if (werewolfAdvancePending) {
    label.textContent = "The turn is ending…";
  } else if (werewolfAdvanceAt) {
    const seconds = Math.max(0, Math.ceil((werewolfAdvanceAt - Date.now()) / 1000));
    label.textContent = seconds ? `Narration finished. Advancing in ${seconds}…` : "Advancing to the next role…";
  } else {
    label.textContent = "Playing the role narration…";
  }
}

function startWerewolfActionWindow(stepKey) {
  if (werewolfAutomationKey !== stepKey || werewolfAdvancePending) return;
  if (werewolfAdvanceAt || werewolfAdvanceTimer) return;
  clearWerewolfAutomationTimers();
  werewolfNarrationPending = false;
  werewolfAdvanceAt = Date.now() + 5_000;
  updateWerewolfCountdown();
  werewolfCountdownInterval = setInterval(updateWerewolfCountdown, 250);
  werewolfAdvanceTimer = setTimeout(async () => {
    if (werewolfAutomationKey !== stepKey || werewolfAdvancePending) return;
    werewolfAdvancePending = true;
    updateWerewolfCountdown();
    try {
      await api("/api/admin/minigames/werewolf/advance-night", {
        method: "POST",
        body: JSON.stringify({ automatic: true }),
      });
      await loadDashboard();
    } catch (error) {
      werewolfAdvancePending = false;
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  }, 5_000);
}

function startWerewolfNarration(step) {
  const stepKey = `${step.night}:${step.role}`;
  if (werewolfAutomationKey !== stepKey) {
    clearWerewolfAutomationTimers();
    stopWerewolfAudio();
    window.speechSynthesis?.cancel();
    werewolfAutomationKey = stepKey;
    werewolfAdvancePending = false;
    werewolfNarrationPending = false;
  }
  if (werewolfAdvanceAt || werewolfAdvancePending || werewolfAdvanceTimer || werewolfNarrationPending) {
    updateWerewolfCountdown();
    return;
  }
  if (werewolfTranscriptState?.failed) return;
  if (!werewolfNarrationEnabled) {
    werewolfNightCueKey = String(step.night);
    startWerewolfActionWindow(stepKey);
    return;
  }
  werewolfNarrationPending = true;
  const nightKey = String(step.night);
  if (werewolfNightCueKey !== nightKey) {
    const cue = `Night ${step.night} is beginning. Everyone, close your eyes and listen for your role.`;
    speakWerewolfLine(cue, "calm", `Night ${step.night} begins`)
      .then(() => {
        werewolfNightCueKey = nightKey;
        werewolfNarrationPending = false;
        startWerewolfNarration(step);
      })
      .catch((error) => {
        latestNotice = { message: error.message, kind: "error" };
        werewolfNarrationPending = false;
        updateWerewolfCountdown();
      });
    updateWerewolfCountdown();
    return;
  }
  const rolePrompt = step.actors?.length
    ? werewolfNarrationLines[step.role] || `${step.name}, wake up and take your turn.`
    : `${step.name}, close your eyes. Your card is in the center, so no player takes an action.`;
  const narration = `Everyone, keep your eyes closed. ${rolePrompt} Everyone, close your eyes again.`;
  speakWerewolfLine(narration, "calm", `Night ${step.night} · ${step.name} wakes`)
    .then(() => startWerewolfActionWindow(stepKey))
    .catch((error) => {
      latestNotice = { message: error.message, kind: "error" };
      werewolfNarrationPending = false;
      updateWerewolfCountdown();
    });
  updateWerewolfCountdown();
}

function toggleWerewolfNarration() {
  werewolfNarrationEnabled = !werewolfNarrationEnabled;
  if (!werewolfNarrationEnabled) {
    werewolfAudioUnlockWaiters.splice(0).forEach((resolve) => resolve(false));
    stopWerewolfAudio();
    window.speechSynthesis?.cancel();
    if (werewolfTranscriptHideTimer) clearTimeout(werewolfTranscriptHideTimer);
    werewolfTranscriptHideTimer = null;
    werewolfTranscriptState = null;
    updateWerewolfTranscriptOverlay();
    const step = werewolfCurrentStep;
    if (step) startWerewolfActionWindow(`${step.night}:${step.role}`);
  }
  const text = werewolfNarrationEnabled ? "Mute voice narration" : "Turn on voice narration";
  const pageToggle = document.querySelector("#werewolf-voice-toggle");
  const overlayToggle = document.querySelector("#werewolf-transcript-toggle");
  if (pageToggle) pageToggle.textContent = text;
  if (overlayToggle) overlayToggle.textContent = text;
}

function wireWerewolfAutomation(werewolf) {
  werewolfCurrentStep = werewolf.status === "night" ? werewolf.step : null;
  const toggle = document.querySelector("#werewolf-voice-toggle");
  if (toggle) toggle.textContent = werewolfNarrationEnabled ? "Mute voice narration" : "Turn on voice narration";
  if (toggle) toggle.onclick = toggleWerewolfNarration;
  const transcriptToggle = document.querySelector("#werewolf-transcript-toggle");
  if (transcriptToggle) transcriptToggle.onclick = toggleWerewolfNarration;

  if (werewolf.status !== "night") {
    clearWerewolfAutomationTimers();
    if (werewolfAutomationKey) {
      stopWerewolfAudio();
      window.speechSynthesis?.cancel();
    }
    werewolfAutomationKey = null;
    werewolfAdvancePending = false;
    werewolfNarrationPending = false;
    if (werewolf.status === "setup") werewolfNightCueKey = null;
    return;
  }
  if (werewolf.step) startWerewolfNarration(werewolf.step);
  else updateWerewolfCountdown();
}

function renderWerewolfAdmin(werewolf, participants) {
  let body = "";
  if (werewolf.status === "setup") {
    body = renderWerewolfSetup(werewolf, participants);
  } else if (werewolf.status === "night") {
    const step = werewolf.step;
    const order = ["Doppelganger", "Knight", "Werewolf", "Henchman", "Vampire", "Seer", "Mason", "Couple", "Troublemaker", "Robber"];
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Night ${werewolf.night} · Automatic narration</p><h2>${step ? `${escapeHtml(step.name)} wakes` : "Night actions"}</h2><p class="muted">${step ? `${step.actors.length ? `Waiting for active players to act.` : "No active players have this role."} ${step.requiredCount ? `${step.submittedCount}/${step.requiredCount} actions submitted.` : ""}` : "All night roles have acted."}</p><p class="notice" id="werewolf-countdown" role="status" aria-live="polite">Starting narration…</p><p class="subtle">Each role gets a 5 second action window after its spoken prompt. The game advances automatically; actions not submitted in time are skipped. Keep this host page open during Werewolf.</p><button class="button secondary small" id="werewolf-voice-toggle" type="button">Mute voice narration</button>${renderWerewolfVoicePicker()}<ol class="werewolf-order">${order.map((name) => `<li class="${step?.name === name ? "current" : ""}">${name}</li>`).join("")}</ol><div class="werewolf-public-log">${renderWerewolfPublicLog(werewolf)}</div><details class="werewolf-moderator-details"><summary>Role key</summary>${renderWerewolfAssignments(werewolf.roleAssignments)}</details></section></main>`;
  } else if (werewolf.status === "day") {
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Day ${werewolf.night} · Discussion and vote</p><h2>Vote out one player</h2><p class="muted">${werewolf.votesSubmitted} of ${werewolf.votesRequired} living players have voted. The Mayor's vote counts twice. If anyone is still missing a vote when time expires, the vote is skipped.</p><p class="notice" id="werewolf-discussion-countdown" role="status">Discussion time remaining: ${werewolfDiscussionTimeText(werewolf.discussionEndsAt)}</p>${renderWerewolfVoicePicker()}<div class="werewolf-alive-list">${werewolf.alivePlayers.map((player) => `<span>${escapeHtml(player.name)}</span>`).join("")}</div>${renderWerewolfPublicLog(werewolf)}<details class="werewolf-moderator-details"><summary>Role key</summary>${renderWerewolfAssignments(werewolf.roleAssignments)}</details></section></main>`;
  } else if (werewolf.status === "hunter") {
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Hunter's last shot</p><h2>Waiting for the Hunter</h2><p class="muted">The voted-out Hunter chooses one living player on their own screen.</p>${renderWerewolfPublicLog(werewolf)}</section></main>`;
  } else if (werewolf.status === "finished") {
    const originalVampireWinners = werewolf.winner === "Vampires" ? `<p class="success">Original Vampire winner: ${werewolf.winnerPlayers.map((player) => escapeHtml(player.name)).join(", ") || "none"}. Players turned by a bite do not win.</p>` : "";
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Werewolf · Game over</p><h2>${escapeHtml(werewolf.winner)} ${werewolf.winner === "Village" ? "wins" : "win"}</h2><p class="muted">${escapeHtml(werewolf.outcome)}</p>${originalVampireWinners}${renderWerewolfPublicLog(werewolf)}${renderWerewolfAssignments(werewolf.roleAssignments)}<h3>Center cards</h3><div class="werewolf-center-cards werewolf-center-reveal">${werewolf.centerCards.map((card) => `<span>${escapeHtml(card.roleName)}</span>`).join("")}</div></section></main>`;
  }
  return `<div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / Werewolf</span><button class="button danger small" id="werewolf-reset" type="button">Reset game</button></div>${body}`;
}

function renderWerewolfAssignments(assignments = []) {
  return `<div class="werewolf-role-assignments">${assignments.map((entry) => `<div><span>${escapeHtml(entry.name)}</span><strong>${escapeHtml(entry.roleName)}</strong><span>${entry.alive ? "Alive" : "Out"}</span></div>`).join("")}</div>`;
}

function renderWerewolfPlayer(werewolf, participant) {
  const you = werewolf.you;
  let body = "";
  if (werewolf.status === "setup") {
    body = `<section class="card werewolf-card"><p class="eyebrow">Werewolf · Waiting</p><h2>Wait for the host</h2><p class="muted">The host is choosing the roles and setting aside three face-down center cards.</p></section>`;
  } else if (werewolf.status === "night") {
    body = `<section class="card werewolf-card"><p class="eyebrow">Night ${werewolf.night}${werewolf.step ? ` · ${escapeHtml(werewolf.step.name)} wakes` : ""}</p><h2>${you.alive ? `Your card: ${escapeHtml(you.roleName)}` : "You are out"}</h2>${renderWerewolfBiteStatus(you)}${you.alive ? `<p class="muted">${you.stepRole ? `You are acting as ${escapeHtml(werewolf.roleList.find((role) => role.id === you.stepRole)?.name || you.stepRole)}.` : "Keep your role secret and wait for your turn."}</p>${renderWerewolfNightAction(werewolf)}` : `<p class="muted">Watch the rest of the game.</p>`}${renderWerewolfPrivateInfo(you.privateInfo)}</section>`;
  } else if (werewolf.status === "day") {
    body = `<section class="card werewolf-card"><p class="eyebrow">Day ${werewolf.night} · Discussion</p><h2>${you.alive ? "Discuss and vote" : "You are out"}</h2>${renderWerewolfBiteStatus(you)}<p class="notice">${werewolf.votesRequired - werewolf.votesSubmitted} votes remain · ${werewolfDiscussionTimeText(werewolf.discussionEndsAt)} left. If not everyone votes in time, the vote is skipped.</p>${you.alive && you.canVote ? you.hasVoted ? `<p class="success">Your vote is recorded. The result appears when everyone has voted.</p>` : `<form class="werewolf-form" id="werewolf-vote-form">${renderWerewolfRoleSelect("targetId", "Vote for a player", [{ id: "__none__", name: "No one" }, ...you.voteOptions])}<button class="button full" type="submit">Cast vote</button></form>` : `<p class="muted">You cannot vote this day.</p>`}${renderWerewolfPublicLog(werewolf)}${renderWerewolfPrivateInfo(you.privateInfo)}</section>`;
  } else if (werewolf.status === "hunter") {
    body = `<section class="card werewolf-card"><p class="eyebrow">Hunter's last shot</p><h2>${you.canHunterShoot ? "Choose someone to take down" : "Waiting for the Hunter"}</h2>${you.canHunterShoot ? `<form class="werewolf-form" id="werewolf-hunter-form">${renderWerewolfRoleSelect("targetId", "Choose a living player", werewolf.targetOptions.filter((target) => target.id !== you.id))}<button class="button danger full" type="submit">Take them down</button></form>` : `<p class="muted">The voted-out Hunter is choosing a target.</p>`}${renderWerewolfPublicLog(werewolf)}</section>`;
  } else if (werewolf.status === "finished") {
    const originalVampireWinners = werewolf.winner === "Vampires" ? `<p class="success">Original Vampire winner: ${werewolf.winnerPlayers.map((player) => escapeHtml(player.name)).join(", ") || "none"}. Players turned by a bite do not win.</p>` : "";
    body = `<section class="card werewolf-card"><p class="eyebrow">Werewolf · Game over</p><h2>${escapeHtml(werewolf.winner)} ${werewolf.winner === "Village" ? "wins" : "win"}</h2><p class="muted">${escapeHtml(werewolf.outcome)}</p>${originalVampireWinners}<p>Your role was <strong>${escapeHtml(you.aliveRoleName || you.roleName)}</strong>.</p>${renderWerewolfAssignments(werewolf.roleAssignments || [])}<h3>Center cards</h3><div class="werewolf-center-cards werewolf-center-reveal">${werewolf.centerCards.map((card) => `<span>${escapeHtml(card.roleName)}</span>`).join("")}</div>${renderWerewolfPublicLog(werewolf)}</section>`;
  }
  return `<main class="werewolf-layout"><section class="player-hero"><div><p class="eyebrow">Werewolf</p><h2>${escapeHtml(participant.name)}</h2><p class="muted">Keep your role card private.</p></div><div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div></section>${body}</main>`;
}

function renderWerewolfPrivateInfo(entries = []) {
  if (!entries.length) return "";
  return `<section class="werewolf-private-info"><p class="eyebrow">Private information</p>${entries.map((entry) => `<p>${escapeHtml(entry.message)}</p>`).join("")}</section>`;
}

function renderWerewolfBiteStatus(you) {
  if (!you?.wasBitten) return "";
  const text = you.wasTurnedByBite
    ? "You were bitten and have turned into a Vampire. You may tell the others, but only the original Vampire wins."
    : "You were bitten by a Vampire. You may tell the others. If you survive two nights, you will turn into a Vampire; only the original Vampire wins.";
  return `<p class="notice werewolf-bite-status" role="status">${escapeHtml(text)}</p>`;
}

function wireWerewolfActions(isAdmin, werewolf) {
  if (isAdmin) wireWerewolfAutomation(werewolf);
  wireWerewolfDiscussionCountdown(werewolf, isAdmin);
  document.querySelector("#werewolf-voice-select")?.addEventListener("change", (event) => {
    werewolfVoicePreference = event.currentTarget.value;
    localStorage.setItem("werewolf-voice-preference", werewolfVoicePreference);
  });
  const send = async (button, endpoint, body, successMessage = "") => {
    button.disabled = true;
    try {
      const result = await api(endpoint, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
      if (successMessage) latestNotice = { message: successMessage, kind: "success" };
      else if (result.werewolf?.roundNotice) latestNotice = { message: result.werewolf.roundNotice, kind: "notice" };
      document.activeElement?.blur?.();
      await loadDashboard();
      return result;
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      document.activeElement?.blur?.();
      await loadDashboard();
    }
  };

  document.querySelectorAll(".werewolf-role-count").forEach((input) => input.addEventListener("change", async (event) => {
    const control = event.currentTarget;
    await send(control, "/api/admin/minigames/werewolf/role-count", {
      roleId: control.dataset.roleId,
      count: Number(control.value),
    });
  }));
  document.querySelector("#werewolf-start")?.addEventListener("click", (event) => {
    unlockWerewolfAudio();
    send(event.currentTarget, "/api/admin/minigames/werewolf/start", {});
  });
  document.querySelector("#werewolf-advance")?.addEventListener("click", (event) =>
    send(event.currentTarget, "/api/admin/minigames/werewolf/advance-night", {}));
  document.querySelector("#werewolf-close-vote")?.addEventListener("click", (event) =>
    send(event.currentTarget, "/api/admin/minigames/werewolf/close-vote", {}));
  document.querySelector("#werewolf-reset")?.addEventListener("click", async (event) => {
    if (!window.confirm("Start a new Werewolf game? Current roles and game progress will be cleared.")) return;
    await send(event.currentTarget, "/api/admin/minigames/werewolf/reset", {}, "Werewolf setup is ready. Choose the roles for a new game.");
  });

  document.querySelector("#werewolf-action-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const type = form.dataset.actionType;
    const body = {};
    if (type === "swap-two") {
      body.targetIds = [values.get("firstId"), values.get("secondId")];
    } else if (type === "seer") {
      const [targetType, value] = String(values.get("seerTarget") || "").split(":");
      body.targetType = targetType;
      if (targetType === "center") body.centerIndex = Number(value);
      else body.targetId = value;
    } else {
      body.targetId = values.get("targetId");
      if (type === "vampire") body.mode = values.get("mode");
    }
    send(form.querySelector("button[type=submit]"), "/api/player/minigames/werewolf/action", body);
  });
  document.querySelector("#werewolf-vote-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    send(button, "/api/player/minigames/werewolf/vote", { targetId: new FormData(form).get("targetId") });
  });
  document.querySelector("#werewolf-hunter-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    send(button, "/api/player/minigames/werewolf/hunter", { targetId: new FormData(form).get("targetId") });
  });
}

function wireJeopardyAdminActions(jeopardy, miniGame = false) {
  const base = miniGame ? "/api/admin/minigames/jeopardy" : "/api/admin/jeopardy";
  const performAction = async (button, endpoint, body = {}, successMessage = "") => {
    button.disabled = true;
    try {
      const result = await api(endpoint, { method: "POST", body: JSON.stringify(body) });
      if (successMessage) latestNotice = { message: successMessage, kind: "success" };
      else if (result.result?.correct === false) latestNotice = { message: "Marked incorrect. The next participant can buzz in.", kind: "notice" };
      else if (result.result?.bonusAvailable) latestNotice = { message: `Correct! +${result.result.points} points. The follow-up can double the score.`, kind: "success" };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  };
  document.querySelectorAll("[data-jeopardy-question]").forEach((button) => button.addEventListener("click", () =>
    performAction(button, `${base}/select`, { questionId: button.dataset.jeopardyQuestion })));
  document.querySelectorAll("[data-jeopardy-judge]").forEach((button) => button.addEventListener("click", () =>
    performAction(button, `${base}/judge`, { correct: button.dataset.jeopardyJudge === "true" })));
  document.querySelector("#jeopardy-bonus-correct")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, `${base}/judge`, { correct: true }));
  document.querySelector("#jeopardy-bonus-incorrect")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, `${base}/judge`, { correct: false }));
  document.querySelector("#jeopardy-reveal-bonus")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, `${base}/bonus`));
  document.querySelector("#jeopardy-skip-bonus")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, `${base}/skip-bonus`));
  document.querySelector("#jeopardy-skip")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, `${base}/skip`));
  document.querySelector("#continue-round-two")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, "/api/admin/game/jeopardy/continue", {}, "Jeopardy complete. Round 2 is ready."));
  document.querySelector("#jeopardy-reset-game")?.addEventListener("click", async (event) => {
    if (!window.confirm("Reset the game? This clears auction progress, bids, results, Jeopardy scores, and balances. Participant names and gift details will be kept.")) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { reset } = await api("/api/admin/game/reset", { method: "POST" });
      latestNotice = {
        message: `Game reset. ${reset.discardedAuctions} auction round${reset.discardedAuctions === 1 ? "" : "s"} and ${reset.discardedBids} bid${reset.discardedBids === 1 ? "" : "s"} cleared. Participant names and gift details were kept.`,
        kind: "success",
      };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });
  document.querySelector("#jeopardy-reset-mini")?.addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    try {
      await api("/api/admin/minigames/jeopardy/reset", { method: "POST" });
      latestNotice = { message: "Jeopardy ended. Edit the question bank or choose categories for a new game.", kind: "success" };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });
}

function wireMiniJeopardySetup(jeopardy) {
  wireMiniGameNavigation();
  document.querySelectorAll("[data-jeopardy-category]").forEach((input) => input.addEventListener("change", () => {
    miniJeopardySelection = [...document.querySelectorAll("[data-jeopardy-category]:checked")].map((entry) => entry.dataset.jeopardyCategory);
  }));
  document.querySelector("#jeopardy-edit-toggle")?.addEventListener("click", () => {
    jeopardyEditorOpen = true;
    jeopardyEditingCategoryId = null;
    jeopardyEditingCategoryDraft = null;
    loadDashboard();
  });
  document.querySelectorAll("[data-edit-jeopardy-category]").forEach((button) => button.addEventListener("click", () => {
    jeopardyEditingCategoryId = button.dataset.editJeopardyCategory;
    jeopardyEditingCategoryDraft = null;
    loadDashboard();
  }));
  document.querySelector("#jeopardy-edit-close")?.addEventListener("click", () => {
    jeopardyEditorOpen = false;
    jeopardyEditingCategoryId = null;
    jeopardyEditingCategoryDraft = null;
    loadDashboard();
  });
  document.querySelector("#jeopardy-add-category")?.addEventListener("click", () => {
    const n = Date.now().toString(36);
    jeopardyEditingCategoryDraft = {
      id: `custom-${n}`,
      name: "",
      questions: [20, 40, 60, 80, 100].map((value) => ({ id: `custom-${n}-${value}`, value, clue: "", answer: "", bonusClue: "", bonusAnswer: "", media: null })),
    };
    jeopardyEditingCategoryId = jeopardyEditingCategoryDraft.id;
    loadDashboard();
  });
  document.querySelector("#jeopardy-cancel-category")?.addEventListener("click", () => {
    jeopardyEditingCategoryId = null;
    jeopardyEditingCategoryDraft = null;
    document.activeElement?.blur?.();
    loadDashboard();
  });
  document.querySelector("#jeopardy-editor-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fieldset = event.currentTarget.querySelector(".jeopardy-edit-category");
    const name = fieldset.querySelector(".jeopardy-category-name").value.trim();
    const category = {
      id: fieldset.dataset.categoryId || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      name,
      questions: [...fieldset.querySelectorAll(".jeopardy-edit-question")].map((question) => {
        const mediaType = question.querySelector(".jeopardy-media-type").value;
        const mediaUrl = question.querySelector(".jeopardy-media-url").value.trim();
        return {
          value: Number(question.dataset.value),
          clue: question.querySelector(".jeopardy-clue-input").value,
          answer: question.querySelector(".jeopardy-answer-input").value,
          bonusClue: question.querySelector(".jeopardy-bonus-clue-input").value,
          bonusAnswer: question.querySelector(".jeopardy-bonus-answer-input").value,
          media: mediaType && mediaUrl ? { type: mediaType, url: mediaUrl } : null,
        };
      }),
    };
    const categoryIndex = jeopardy.categories.findIndex((entry) => entry.id === category.id);
    const categories = [...jeopardy.categories];
    if (categoryIndex === -1) categories.push(category);
    else categories[categoryIndex] = category;
    try {
      await api("/api/admin/minigames/jeopardy/categories", { method: "PUT", body: JSON.stringify({ categories }) });
      miniJeopardySelection = miniJeopardySelection.filter((id) => categories.some((category) => category.id === id));
      jeopardyEditingCategoryId = null;
      jeopardyEditingCategoryDraft = null;
      latestNotice = { message: `${category.name} saved. Choose another category to edit or close the editor.`, kind: "success" };
      document.activeElement?.blur?.();
      await loadDashboard();
    } catch (error) {
      jeopardyEditingCategoryDraft = category;
      latestNotice = { message: error.message, kind: "error" };
      document.activeElement?.blur?.();
      await loadDashboard();
    }
  });
  document.querySelector("#jeopardy-start-mini")?.addEventListener("click", async (event) => {
    const categoryIds = miniJeopardySelection || [...document.querySelectorAll("[data-jeopardy-category]:checked")].map((input) => input.dataset.jeopardyCategory);
    try {
      event.currentTarget.disabled = true;
      await api("/api/admin/minigames/jeopardy/start", { method: "POST", body: JSON.stringify({ categoryIds }) });
      miniJeopardySelection = null;
      jeopardyEditorOpen = false;
      latestNotice = { message: "Jeopardy started. Pick the first clue.", kind: "success" };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });
}

function wireAdminActions() {
  document.querySelector("#reset-game")?.addEventListener("click", async (event) => {
    if (!window.confirm("Reset the game? This deletes all auction rounds, bids, and results; resets balances and penalties; and unlocks participant setup. Participant names and gift details will be kept. This cannot be undone.")) {
      return;
    }
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { reset } = await api("/api/admin/game/reset", { method: "POST" });
      latestNotice = {
        message: `Game reset. ${reset.discardedAuctions} auction round${reset.discardedAuctions === 1 ? "" : "s"} and ${reset.discardedBids} bid${reset.discardedBids === 1 ? "" : "s"} cleared. Participant names and gift details were kept.`,
        kind: "success",
      };
      wheelSpinning = false;
      await loadDashboard();
    } catch (error) {
      button.disabled = false;
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });

  document.querySelectorAll(".participant-details").forEach((details) => {
    details.addEventListener("toggle", () => {
      const participantId = details.dataset.detailsId;
      if (details.open) {
        expandedParticipantDetails.add(participantId);
      } else {
        expandedParticipantDetails.delete(participantId);
      }
    });
  });

  document.querySelector("#toggle-add-participant")?.addEventListener("click", () => {
    const button = document.querySelector("#toggle-add-participant");
    addParticipantFormOpen = button.getAttribute("aria-expanded") !== "true";
    loadDashboard();
  });

  document.querySelector("#add-participant")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    const form = new FormData(event.currentTarget);
    try {
      const { participant } = await api("/api/admin/participants", {
        method: "POST",
        body: JSON.stringify({
          name: form.get("name"),
        }),
      });
      latestNotice = {
        message: `${participant.name} was added. They can sign in using their name.`,
        kind: "success",
      };
      document.activeElement?.blur();
      await loadDashboard();
    } catch (error) {
      button.disabled = false;
      event.currentTarget.insertAdjacentHTML("beforeend", `<p class="error">${escapeHtml(error.message)}</p>`);
    }
  });

  document.querySelector("#start-auction")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const shouldSpin = button.dataset.spin === "true";
    const wheel = shouldSpin ? document.querySelector("#wheel") : null;
    const resultLabel = document.querySelector("#wheel-result");
    wheelSpinning = shouldSpin;
    try {
      const { auction } = await api("/api/admin/auction/start", { method: "POST" });
      if (wheel) {
        const selectedGift = auction.gifts[0];
        const labels = [...wheel.querySelectorAll("text[data-gift-id]")];
        const selectedIndex = labels.findIndex(
          (label) => label.dataset.giftId === selectedGift.id,
        );
        if (selectedIndex === -1) {
          throw new Error("The selected gift was not on the spin wheel. Refresh and try again.");
        }
        const segmentAngle = 360 / labels.length;
        const middleAngle = -90 + (selectedIndex + 0.5) * segmentAngle;
        const landingAngle = ((-middleAngle) % 360 + 360) % 360;
        wheel.style.setProperty("--spin-rotation", `${1800 + landingAngle}deg`);
        wheel.style.transform = "rotate(0deg)";
        wheel.classList.remove("spinning");
        void wheel.offsetWidth;
        wheel.classList.add("spinning");
        if (resultLabel) resultLabel.textContent = "The wheel is spinningâ€¦";
        await new Promise((resolve) => {
          wheel.addEventListener("animationend", resolve, { once: true });
          setTimeout(resolve, 5600);
        });
        if (resultLabel) {
          resultLabel.textContent = auction.phase === 2
            ? `Round 2 auctioneer: ${auction.auctioneerName} â€” ${selectedGift.ownerName}'s opened gift is up!`
            : `Auctioneer: ${auction.auctioneerName || selectedGift.ownerName} â€” their gift is up first!`;
        }
        await new Promise((resolve) => setTimeout(resolve, 1400));
      }
      wheelSpinning = false;
      await loadDashboard();
    } catch (error) {
      wheelSpinning = false;
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });

  document.querySelector("#cancel-auction")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!window.confirm("Cancel this round and return to the spin wheel? Any bids will be removed; balances and penalties will not change.")) {
      return;
    }
    button.disabled = true;
    try {
      const { auction } = await api("/api/admin/auction/cancel", { method: "POST" });
      latestNotice = {
        message: auction.discardedBids
          ? `Round cancelled. ${auction.discardedBids} bid${auction.discardedBids === 1 ? "" : "s"} discarded; balances and penalties were unchanged.`
          : "Round cancelled. No bids were discarded, and balances and penalties were unchanged.",
        kind: "success",
      };
      await loadDashboard();
    } catch (error) {
      latestNotice = { message: error.message, kind: "error" };
      await loadDashboard();
    }
  });

  document.querySelector("#close-auction")?.addEventListener("click", (event) =>
    closeAuctionFromButton(
      event.currentTarget,
      "/api/admin/auction/close",
      ".auction-card",
    ),
  );

  document.querySelectorAll(".delete-participant").forEach((button) => {
    button.addEventListener("click", async () => {
      const participantName = button.dataset.name;
      if (!window.confirm(`Delete ${participantName}? This cannot be undone.`)) {
        return;
      }
      button.disabled = true;
      try {
        await api(`/api/admin/participants/${encodeURIComponent(button.dataset.id)}`, {
          method: "DELETE",
        });
        latestNotice = {
          message: `${participantName} was removed from the participant list.`,
          kind: "success",
        };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
  });

  document.querySelectorAll(".set-jeopardy-host").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const isHost = button.dataset.isHost !== "true";
        const { participant } = await api(`/api/admin/participants/${encodeURIComponent(button.dataset.id)}/jeopardy-host`, {
          method: "POST",
          body: JSON.stringify({ isHost }),
        });
        latestNotice = {
          message: isHost
            ? `${participant.name} is now the Jeopardy host. Any previous host was cleared.`
            : `${participant.name} is no longer the Jeopardy host.`,
          kind: "success",
        };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
  });
}

function updateAdminReadiness(state) {
  for (const participant of state.participants) {
    const row = document.querySelector(
      `.participant-row[data-participant-id="${CSS.escape(participant.id)}"]`,
    );
    const indicator = row?.querySelector("[data-ready-state]");
    if (!indicator) continue;
    indicator.textContent = participant.ready ? "Ready" : "Needs details";
    indicator.classList.toggle("ready", participant.ready);
    indicator.classList.toggle("pending", !participant.ready);
    const details = row.querySelector(".participant-detail-content");
    if (details) {
      details.innerHTML = participant.ready
        ? `<p><strong>Gift hint:</strong> ${escapeHtml(participant.giftHint)}</p><p><strong>Person drawn:</strong> ${escapeHtml(participant.drawnName)}</p>`
        : `<p class="subtle">This participant has not entered both details yet.</p>`;
    }
  }

  const incompleteCount = state.incompleteProfileCount;
  const notice = document.querySelector("[data-profile-readiness]");
  if (notice) {
    notice.hidden = incompleteCount === 0;
    notice.textContent = incompleteCount === 1
      ? "1 participant still needs to enter gift details before the auction can start."
      : `${incompleteCount} participants still need to enter gift details before the auction can start.`;
  } else if (incompleteCount > 0) {
    const auctionCard = document.querySelector(".auction-card");
    auctionCard?.insertAdjacentHTML(
      "afterbegin",
      `<p class="notice" data-profile-readiness>${incompleteCount} participants still need to enter gift details before the auction can start.</p>`,
    );
  }
  const startButton = document.querySelector("#start-auction");
  if (startButton) {
    startButton.disabled = !state.canStartAuction;
    startButton.textContent = state.participants.length < 2
      ? "Add at least 2 participants"
      : incompleteCount > 0
        ? "Waiting for gift details"
        : state.nextAuctionKind === "final"
          ? "Offer final two gifts"
        : "Spin & start auction";
  }
}

function renderPlayerAuction(state) {
  const auction = state.activeAuction;
  if (!auction) {
    if (state.gameComplete) {
      return `<div class="card"><p class="eyebrow">Game complete</p><h2>Round 2 is finished</h2><p class="muted">Everyone has received their final gift.</p></div>`;
    }
    return `<div class="card"><p class="eyebrow">${state.gamePhase === 2 ? "Round 2 Â· opened gifts" : "On the block"}</p><h2>Waiting for the admin</h2><p class="muted">The next gift will appear here when the admin starts an auction.</p></div>`;
  }
  const finalBidLocked = auction.kind === "final" &&
    auction.highBids.some((highBid) => highBid.isCurrentBidder);
  const giftCards = auction.gifts.map((gift) => {
    const highBid = auction.highBids.find((bid) => bid.giftId === gift.id);
    const ownGift = gift.id === state.participant.id;
    const mayKeepHeldGift = auction.phase === 2 &&
      auction.kind === "single" &&
      auction.auctioneerId === state.participant.id &&
      gift.id === state.participant.roundOneGiftId;
    const heldGift = auction.phase === 2 &&
      gift.id === state.participant.roundOneGiftId &&
      !mayKeepHeldGift;
    const isCurrentBidder = highBid.isCurrentBidder;
    const canWinThisGift = (state.bidEligibleGiftIds || []).includes(gift.id);
    const canBid = state.canBid && canWinThisGift && !ownGift && !heldGift;
    const bidBonus = state.bidBonusByGiftId?.[gift.id] || 0;
    const maxBid = state.participant.balance + bidBonus;
    const canReachMinimum = highBid.minimumNextBid <= maxBid;
    const bidLocked = isCurrentBidder || (auction.kind === "final" && finalBidLocked);
    const canParticipateOnGift = !ownGift && (!heldGift || mayKeepHeldGift);
    const showBidForm = (canBid || (finalBidLocked && canParticipateOnGift)) &&
      (canReachMinimum || bidLocked);
    return `
      <article class="auction-gift ${bidBonus > 0 ? "bonus-eligible" : ""}">
        <p class="gift-owner">${auction.kind === "final"
          ? "Final gift"
          : auction.phase === 2
            ? `Opened gift${gift.ownerName ? ` Â· from ${escapeHtml(gift.ownerName)}` : ""}`
            : "Gift on the block"}</p>
        <h3>${escapeHtml(gift.hint)}</h3>
        ${bidBonus > 0 ? `<p class="bid-bonus" role="status">Your drawn-person advantage: +$${bidBonus} on this gift only. If you win, only the amount above $${bidBonus} is deducted; unused bonus does not carry over.</p>` : ""}
        <div class="bid-info">
          <span>High bid: <strong>$${highBid.amount}</strong></span>
          <span>Next bid: <strong>$${highBid.minimumNextBid}</strong></span>
        </div>
        ${isCurrentBidder ? `<p class="success">You are currently the highest bidder at $${highBid.amount}. Your bid boxes are locked until someone raises it.</p>` : ""}
        ${ownGift ? `<p class="subtle">You cannot bid on your own gift.</p>` : ""}
        ${heldGift ? `<p class="subtle">You cannot bid on the gift you received in Round 1.</p>` : ""}
        ${mayKeepHeldGift && canWinThisGift ? `<p class="notice">You may bid on this gift to keep it.</p>` : ""}
        ${!ownGift && !heldGift && !canWinThisGift ? `<p class="notice">A win on this gift would leave no valid assignment for the other participant.</p>` : ""}
        ${showBidForm ? `
          <form class="bid-form" data-gift-id="${escapeHtml(gift.id)}">
            ${auction.kind === "final" ? `<input type="hidden" name="giftId" value="${escapeHtml(gift.id)}">` : ""}
            <div class="field">
              <label for="bid-${escapeHtml(gift.id)}">${bidLocked ? "Your final bid is leading" : highBid.amount === 0 ? "Opening bid ($50)" : `Your bid (over $${highBid.amount}, up to $${maxBid})`}</label>
              <input id="bid-${escapeHtml(gift.id)}" name="amount" type="number" min="${highBid.minimumNextBid}" max="${Math.min(maxBid, highBid.amount === 0 ? 50 : maxBid)}" step="1" placeholder="${highBid.minimumNextBid}" ${bidLocked ? "disabled" : ""} required>
            </div>
            <button class="button" type="submit" ${bidLocked ? "disabled" : ""}>${bidLocked ? "Bid locked" : "Place bid"}</button>
          </form>` : canBid
            ? `<p class="notice">The next bid ($${highBid.minimumNextBid}) is above your available bid limit of $${maxBid}.</p>`
            : ""}
      </article>`;
  }).join("");
  const finalInfo = auction.kind === "final"
    ? `<p class="notice">The highest bid wins the exact gift it was placed on. The other remaining participant gets the other gift. You may bid on either gift ${auction.phase === 2 ? "that is neither your own nor the one you received in Round 1" : "that is not yours"}.</p>`
    : "";
  const noBidMessage = !state.canBid
    ? `<p class="notice">${state.participant.wonGiftId ? `You already won a gift in Round ${state.gamePhase}, so you can't bid again this round.` : "You are not eligible to bid on this gift."}</p>`
    : "";
  return `
    <section class="card auction-card player-auction" data-auction-kind="${auction.kind}">
      <p class="eyebrow">Round ${state.gamePhase} Â· Auction ${state.phaseAuctionNumber}</p>
      <h2>${auction.phase === 2 ? "Opened gift auction" : auction.kind === "final" ? "The final two gifts" : "Your next chance"}</h2>
      <p class="auction-status">The opening bid is $50. After that, raise the current bid by any whole-dollar amount.</p>
      ${auction.phase === 2 ? `<p class="notice">Round 2 winners replace their Round 1 gift. Your remaining balance carries over.</p>` : ""}
      ${auction.auctioneerName ? `<p class="notice">${escapeHtml(auction.auctioneerName)} is the auctioneer for this gift.</p>` : ""}
      ${auction.phase === 2 && auction.kind === "single" && auction.highBids.every((bid) => bid.amount === 0)
        ? `<p class="notice">If no one bids within 20 seconds, the gift will go to the auctioneer${auction.autoAwardAt ? ` in ${Math.max(0, Math.ceil((Date.parse(auction.autoAwardAt) - Date.now()) / 1000))} seconds` : ""}.</p>`
        : ""}
      ${finalBidLocked ? `<p class="success">You currently lead one of the final gifts. Both bid boxes are locked until someone raises your bid.</p>` : ""}
      ${finalInfo}
      ${giftCards}
      ${noBidMessage}
      ${state.canCloseAuction ? `<button class="button danger full" id="participant-close-auction" type="button" ${auction.phase === 1 && auction.highBids.every((bid) => bid.amount === 0) ? "disabled" : ""}>Close bidding</button>` : ""}
    </section>`;
}

function renderProfileForm(participant, availableParticipants) {
  const options = availableParticipants.map((entry) => `
    <option value="${escapeHtml(entry.id)}" ${participant.drawnParticipantId === entry.id ? "selected" : ""}>${escapeHtml(entry.name)}</option>
  `).join("");
  return `
    <section class="card">
      <p class="eyebrow">${participant.profileComplete ? "Update your details" : "Finish setting up"}</p>
      <h2>${participant.profileComplete ? "Your gift details" : "Add your gift details"}</h2>
      <p class="muted">Only you can enter and view these details. The gift hint will be used during its auction.</p>
      <form id="profile-form" class="participant-form">
        <div class="field">
          <label for="profile-hint">Hint for your gift</label>
          <input id="profile-hint" name="giftHint" maxlength="160" value="${escapeHtml(participant.giftHint)}" required>
        </div>
        <div class="field">
          <label for="profile-drawn">Person you drew</label>
          <select id="profile-drawn" name="drawnParticipantId" required ${availableParticipants.length === 0 ? "disabled" : ""}>
            <option value="" ${participant.drawnParticipantId ? "" : "selected"} disabled>Choose a participant</option>
            ${options}
          </select>
        </div>
        ${availableParticipants.length === 0 ? `<p class="notice">Every other participant has already been drawn. Ask someone to review their choice.</p>` : ""}
        <button class="button" type="submit" ${availableParticipants.length === 0 ? "disabled" : ""}>Save my details</button>
      </form>
    </section>`;
}

function renderPlayer(state) {
  if (currentView !== "minigames" && (
    document.activeElement?.closest(".bid-form") ||
    document.activeElement?.closest("#profile-form")
  )) return;
  if (currentView === "minigames" && selectedMiniGame === "werewolf" && document.activeElement?.closest(".werewolf-form")) return;
  if (currentView === "minigames" && selectedMiniGame === "letterjam" && document.activeElement?.closest(".letter-jam-hint-form")) return;
  if (currentView === "minigames" && selectedMiniGame === "jeopardy" && document.activeElement?.closest("#jeopardy-editor-form")) return;
  const participant = state.participant;
  const notice = noticeHtml();
  const gameStarted = !state.canEditProfile;
  const showProfileForm = !gameStarted && (!participant.profileComplete || profileFormOpen);
  if (currentView === "minigames") {
    if (!selectedMiniGame) {
      app.innerHTML = `${topbar("Participant")}${notice}<section class="player-hero"><div><p class="eyebrow">Welcome to the mini games</p><h2>${escapeHtml(participant.name)}</h2><p class="muted">Choose a game from the library.</p></div><div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div></section>${renderMiniGamesHub(state.mindGame, state.werewolf, state.letterJamGame, state.miniJeopardy)}`;
      wireSignOut();
      wireMiniGamesHub();
      return;
    }
    if (selectedMiniGame === "werewolf") {
      app.innerHTML = `${topbar("Participant")}${notice}${renderWerewolfPlayer(state.werewolf, participant)}`;
      wireSignOut();
      wireMiniGameNavigation();
      wireWerewolfActions(false, state.werewolf);
      return;
    }
    if (selectedMiniGame === "letterjam") {
      app.innerHTML = `${topbar("Participant")}${notice}<section class="player-hero"><div><p class="eyebrow">Letter Jam</p><h2>${escapeHtml(participant.name)}</h2><p class="muted">Add your letter before or after the letters already on the board.</p></div><div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div></section>${renderLetterJamGame(false, state.letterJamGame, participant)}`;
      wireSignOut();
      wireMiniGameNavigation();
      wireLetterJamPlayerActions(state.letterJamGame);
      return;
    }
    if (selectedMiniGame === "jeopardy") {
      if (state.miniJeopardy.setup) {
        app.innerHTML = `${topbar("Participant")}${notice}${renderMiniJeopardySetup(false, state.miniJeopardy)}`;
      } else {
        app.innerHTML = `${topbar("Participant")}${notice}${renderJeopardyIntermission(false, state.miniJeopardy, true, state.miniJeopardy.isHost)}`;
        if (state.miniJeopardy.isHost) wireJeopardyAdminActions(state.miniJeopardy, true, true);
        document.querySelector("#jeopardy-buzz")?.addEventListener("click", async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            await api("/api/player/minigames/jeopardy/buzz", { method: "POST" });
            latestNotice = { message: "You buzzed in! Give your answer to the admin.", kind: "success" };
            await loadDashboard();
          } catch (error) {
            latestNotice = { message: error.message, kind: "error" };
            await loadDashboard();
          }
        });
      }
      wireSignOut();
      wireMiniGameNavigation();
      return;
    }
    app.innerHTML = `${topbar("Participant")}${notice}<section class="player-hero"><div><p class="eyebrow">Welcome to the mini games</p><h2>${escapeHtml(participant.name)}</h2><p class="muted">Your cards are private until you play them.</p></div><div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div></section>${renderMindGame(false, state.mindGame, participant)}`;
    wireSignOut();
    wireMiniGameNavigation();
    document.querySelectorAll("[data-mind-card]").forEach((button) => button.addEventListener("click", async (event) => {
      const cardButton = event.currentTarget;
      cardButton.disabled = true;
      try {
        const result = await api("/api/player/minigames/mind/play", {
          method: "POST",
          body: JSON.stringify({ number: Number(cardButton.dataset.mindCard) }),
        });
        latestNotice = {
          message: result.result.missedNumber
            ? result.result.gameReset
              ? `You played ${result.result.number} while ${result.result.missedNumber} was waiting. The group ran out of lives, so a new game starts at Round 1.`
              : result.result.restartedRound
                ? `You played ${result.result.number} while ${result.result.missedNumber} was waiting. The group lost one life; Round ${result.result.restartedRound} restarts with fresh cards. ${result.mindGame.lives} lives remain.`
                : `You played ${result.result.number} while ${result.result.missedNumber} was still waiting. The group lost one life; ${result.mindGame.lives} remain. Lower skipped cards were discarded.`
            : result.result.nextRound
              ? `Round ${result.result.completedRound} cleared. Round ${result.result.nextRound} starts now.`
              : result.result.completedRound
                ? `Round ${result.result.completedRound} cleared. The group wins!`
                : `You played ${result.result.number}.`,
          kind: result.result.gameReset ? "notice" : result.result.missedNumber ? "notice" : "success",
        };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    }));
    document.querySelector("#use-mind-shuriken")?.addEventListener("click", async (event) => {
      if (!window.confirm("Use the shared shuriken? It discards the lowest card in every participant's hand.")) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await api("/api/player/minigames/mind/shuriken", { method: "POST" });
        latestNotice = { message: result.mindGame.roundNotice, kind: "success" };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
    return;
  }
  if (state.jeopardyIntermission) {
    app.innerHTML = `
      ${topbar("Participant")}
      ${notice}
      <section class="player-hero">
        <div><p class="eyebrow">Welcome to the auction</p><h2>${escapeHtml(participant.name)}</h2><p class="muted">Your private game details are shown below.</p></div>
        <div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div>
      </section>
      ${renderJeopardyIntermission(false, state.jeopardy, false, state.jeopardy.isHost)}`;
    wireSignOut();
    if (state.jeopardy.isHost) {
      wireJeopardyAdminActions(state.jeopardy, false, true);
      return;
    }
    document.querySelector("#jeopardy-buzz")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await api("/api/player/jeopardy/buzz", { method: "POST" });
        latestNotice = { message: "You buzzed in! Give your answer to the admin.", kind: "success" };
        await loadDashboard();
      } catch (error) {
        latestNotice = { message: error.message, kind: "error" };
        await loadDashboard();
      }
    });
    return;
  }
  app.innerHTML = `
    ${topbar("Participant")}
    ${notice}
    <section class="player-hero">
      <div>
        <p class="eyebrow">Welcome to the auction</p>
        <h2>${escapeHtml(participant.name)}</h2>
        <p class="muted">Your private game details are shown below.</p>
        ${state.gamePhase === 2 && participant.roundOneGiftName
          ? `<p class="notice">Your Round 1 gift came from ${escapeHtml(participant.roundOneGiftName)}. Round 2 wins replace it.</p>`
          : ""}
        ${state.gamePhase === 2 && state.receivedGift
          ? `<p class="success">You have received your Round 2 gift: ${escapeHtml(state.receivedGift.hint)}. Your bidding is disabled for the rest of this round.</p>`
          : ""}
      </div>
      <div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div>
    </section>
    ${!gameStarted && participant.profileComplete && !showProfileForm ? `
      <section class="profile-grid">
        <div class="profile-detail"><span>Your gift hint</span><strong>${escapeHtml(participant.giftHint)}</strong></div>
        <div class="profile-detail"><span>You drew</span><strong>${escapeHtml(participant.drawnName)}</strong></div>
      </section>
      ${state.canEditProfile ? `<button class="button edit" id="edit-profile" type="button">Edit my details</button>` : ""}
    ` : ""}
    ${showProfileForm ? renderProfileForm(participant, state.availableParticipants) : ""}
    ${!participant.profileComplete && !gameStarted ? `<p class="notice">Save your details to let the admin start the auction.</p>` : ""}
    ${participant.profileComplete && participant.consecutiveNoBidRounds > 0 ? `
      <p class="notice">No bid for ${participant.consecutiveNoBidRounds} round${participant.consecutiveNoBidRounds === 1 ? "" : "s"}. If you reach ${Math.ceil((participant.consecutiveNoBidRounds + 1) / 3) * 3} consecutive rounds, your penalty will be $${participant.nextPenalty}.</p>
    ` : ""}
    ${participant.profileComplete && participant.wonGiftId && state.gamePhase !== 2 ? `<p class="success">You have won a gift. Your bidding is complete.</p>` : ""}
    ${participant.profileComplete || gameStarted ? renderPlayerAuction(state) : ""}
    ${!gameStarted && participant.profileComplete && state.recentResult ? `
      <section class="card" style="margin-top:20px">
        <p class="eyebrow">Latest result</p>
        ${state.recentResult.results.map((result) =>
          `<p>${result.wonByMe ? "You won" : "A participant won"} a gift for $${result.amount}.</p>`,
        ).join("") || `<p>No gift was awarded in the latest round.</p>`}
      </section>
    ` : ""}`;
  wireSignOut();
  wireProfileActions();
  wireBidForms();
  wirePlayerAuctionActions();
}

function wireProfileActions() {
  document.querySelector("#edit-profile")?.addEventListener("click", () => {
    profileFormOpen = true;
    loadDashboard();
  });
  document.querySelector("#profile-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const button = formElement.querySelector("button[type=submit]");
    button.disabled = true;
    const form = new FormData(formElement);
    try {
      await api("/api/player/profile", {
        method: "POST",
        body: JSON.stringify({
          giftHint: form.get("giftHint"),
          drawnParticipantId: form.get("drawnParticipantId"),
        }),
      });
      profileFormOpen = false;
      document.activeElement?.blur();
      latestNotice = { message: "Your gift details have been saved.", kind: "success" };
      await loadDashboard();
    } catch (error) {
      button.disabled = false;
      formElement.insertAdjacentHTML("beforeend", `<p class="error">${escapeHtml(error.message)}</p>`);
    }
  });
}

function wireBidForms() {
  document.querySelectorAll(".bid-form").forEach((formElement) => {
    formElement.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submittedForm = event.currentTarget;
      const form = new FormData(submittedForm);
      const auctionCard = submittedForm.closest(".player-auction");
      const formsToLock = auctionCard?.dataset.auctionKind === "final"
        ? [...auctionCard.querySelectorAll(".bid-form")]
        : [submittedForm];
      const controlsToLock = formsToLock.flatMap((formElement) => [
        ...formElement.querySelectorAll('input[name="amount"], button[type="submit"]'),
      ]);
      for (const control of controlsToLock) control.disabled = true;
      try {
        await api("/api/player/bid", {
          method: "POST",
          body: JSON.stringify({
            giftId: submittedForm.dataset.giftId,
            amount: Number(form.get("amount")),
          }),
        });
        document.activeElement?.blur();
        latestNotice = { message: "Your bid is in.", kind: "success" };
        await loadDashboard();
      } catch (error) {
        for (const control of controlsToLock) {
          if (control.isConnected) control.disabled = false;
        }
        if (!submittedForm.isConnected) {
          latestNotice = { message: error.message, kind: "error" };
          await loadDashboard();
          return;
        }
        submittedForm.insertAdjacentHTML("beforeend", `<p class="error">${escapeHtml(error.message)}</p>`);
      }
    });
  });
}

async function closeAuctionFromButton(button, endpoint, cardSelector) {
  button.disabled = true;
  try {
    const result = await api(endpoint, { method: "POST" });
    const summary = result.auction.results.length
      ? result.auction.results.map((entry) =>
        `${entry.participantName} won ${entry.gift.ownerName}'s gift for $${entry.amount}${entry.bonusUsed ? ` (bid $${entry.winningBid}; $${entry.bonusUsed} advantage)` : ""}`,
      ).join("; ")
      : "No bids this auction, so no gift was awarded.";
    const penaltySummary = result.auction.penalties.length
      ? ` Penalties: ${result.auction.penalties.map((entry) => `${entry.participantName} âˆ’$${entry.amount}`).join(", ")}.`
      : "";
    latestNotice = { message: `${summary}${penaltySummary}`, kind: "success" };
    await loadDashboard();
  } catch (error) {
    button.disabled = false;
    document.querySelector(cardSelector)?.insertAdjacentHTML(
      "beforeend",
      `<p class="error">${escapeHtml(error.message)}</p>`,
    );
  }
}

function wirePlayerAuctionActions() {
  document.querySelector("#participant-close-auction")?.addEventListener(
    "click",
    (event) => closeAuctionFromButton(
      event.currentTarget,
      "/api/player/auction/close",
      ".player-auction",
    ),
  );
}

async function loadDashboard(quiet = false) {
  if (!session) return renderLogin();
  try {
    if (session.role === "admin") {
      const state = await api("/api/admin/state");
      if (wheelSpinning) return;
      // Background polling must not replace an open Jeopardy form: doing so
      // discards unsaved input as soon as the user clicks outside a field.
      if (quiet && currentView === "minigames" && selectedMiniGame === "jeopardy" && document.querySelector("#jeopardy-editor-form")) return;
      const jeopardySignature = JSON.stringify(state.miniJeopardy);
      const jeopardyMediaMounted = document.querySelector(".jeopardy-youtube-embed, .jeopardy-reveal-media, .jeopardy-reveal-audio");
      if (quiet && currentView === "minigames" && selectedMiniGame === "jeopardy" && jeopardyMediaMounted && lastJeopardySnapshot === jeopardySignature) return;
      lastJeopardySnapshot = jeopardySignature;
      renderAdmin(state);
    } else {
      const state = await api("/api/player/state");
      const jeopardySignature = JSON.stringify(state.miniJeopardy);
      const jeopardyMediaMounted = document.querySelector(".jeopardy-youtube-embed, .jeopardy-reveal-media, .jeopardy-reveal-audio");
      if (quiet && currentView === "minigames" && selectedMiniGame === "jeopardy" && jeopardyMediaMounted && lastJeopardySnapshot === jeopardySignature) return;
      lastJeopardySnapshot = jeopardySignature;
      renderPlayer(state);
    }
  } catch (error) {
    if (quiet && session) {
      latestNotice = { message: error.message, kind: "error" };
      return;
    }
    if (!session) return;
    app.insertAdjacentHTML("afterbegin", `<p class="error" role="alert">${escapeHtml(error.message)}</p>`);
  }
}

if (session?.role === "admin" || session?.token) {
  startPolling();
  loadDashboard();
} else {
  renderLogin();
}



