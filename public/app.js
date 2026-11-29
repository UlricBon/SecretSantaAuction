const app = document.querySelector("#app");
const sessionKey = "secret-santa-session";
const refreshIntervalMs = 1000;
let session = readSession();
let latestNotice = null;
let pollingTimer = null;
let addParticipantFormOpen = null;
let profileFormOpen = false;
let wheelSpinning = false;
let currentView = "auction";
let selectedMiniGame = null;
let lastAnimatedMindPlayId = null;
let werewolfAutomationKey = null;
let werewolfAdvanceTimer = null;
let werewolfCountdownInterval = null;
let werewolfSpeechWatchdog = null;
let werewolfNarrationPending = false;
let werewolfAdvanceAt = 0;
let werewolfAdvancePending = false;
let werewolfNarrationEnabled = true;
let werewolfVoicePreference = localStorage.getItem("werewolf-voice-preference") || "";
let werewolfAiVoiceAvailable = false;
let werewolfAudioElement = null;
let werewolfAudioCleanup = null;
let werewolfNarrationController = null;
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
  const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
  app.innerHTML = `
    <div class="login-layout">
      <section class="intro">
        <p class="eyebrow">A little holiday competition</p>
        <h1>Secret Santa<br>Auction</h1>
        <p class="intro-copy">A cozy little gift auction for your favorite people. Join as a participant or open the host controls.</p>
      </section>
      <section class="card login-card">
        ${isLocalHost
    ? `<button class="button secondary full" type="button" id="host-controls">Open host controls</button>`
    : `<p class="notice">Host controls are available only on the computer running the app.</p>`}
        <form id="login-form">
          <div class="field">
            <label for="login-name">Your name</label>
            <input id="login-name" name="name" autocomplete="username" maxlength="40" value="${escapeHtml(values.name || "")}" required>
          </div>
          <button class="button full" type="submit">Join as participant</button>
          ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
        </form>
      </section>
    </div>`;

  app.querySelector("#host-controls")?.addEventListener("click", async () => {
    setSession({ role: "admin" });
    await loadDashboard();
  });
  app.querySelector("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const result = await api("/api/login/participant", {
        method: "POST",
        body: JSON.stringify({ name: form.get("name") }),
      });
      setSession({ token: result.token, role: result.role });
      await loadDashboard();
    } catch (loginError) {
      renderLogin(loginError.message, { name: form.get("name") });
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

function renderMiniGamesHub(mindGame, werewolf) {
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
  return `<main class="mini-games-hub"><section class="card mini-games-panel"><p class="eyebrow">Game library</p><h2>Mini games</h2><p class="muted">Choose a game to open it. More games can be added to this list.</p><div class="mini-game-list"><button class="mini-game-tile" type="button" data-open-mini-game="mind"><span class="mini-game-icon" aria-hidden="true">M</span><span class="mini-game-info"><strong>The Mind</strong><span>Play number cards in ascending order without talking.</span></span><span class="mini-game-status">${status}</span><span class="mini-game-arrow" aria-hidden="true">›</span></button><button class="mini-game-tile" type="button" data-open-mini-game="werewolf"><span class="mini-game-icon werewolf-game-icon" aria-hidden="true">W</span><span class="mini-game-info"><strong>Werewolf</strong><span>Hidden roles, night actions, and village votes.</span></span><span class="mini-game-status">${escapeHtml(werewolfStatus)}</span><span class="mini-game-arrow" aria-hidden="true">›</span></button></div></section></main>`;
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
  const notice = noticeHtml();
  if (currentView === "minigames") {
    if (!selectedMiniGame) {
      app.innerHTML = `${topbar("Admin")}${notice}${renderMiniGamesHub(state.mindGame, state.werewolf)}`;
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

function renderJeopardyIntermission(isAdmin, jeopardy) {
  const question = jeopardy?.activeQuestion;
  const answerReveal = jeopardy?.answerReveal;
  const bonusJudgementButtons = isAdmin && (jeopardy?.bonusAnswerOpen || jeopardy?.status === "bonus_clue")
    ? `<div class="jeopardy-judge bonus-judge"><p>Judge ${escapeHtml(jeopardy.responderName)}â€™s bonus answer:</p><button class="button" id="jeopardy-bonus-correct" type="button">Correct</button><button class="button danger" id="jeopardy-bonus-incorrect" type="button">Incorrect</button></div>`
    : "";
  const resultReveal = answerReveal ? `<section class="jeopardy-answer-reveal ${answerReveal.hostAwarded ? "host-award" : answerReveal.correct ? "correct" : "incorrect"}" aria-live="polite"><p class="eyebrow">${answerReveal.hostAwarded ? "No one answered · Host award" : answerReveal.correct ? "Correct answer" : "Answer revealed"}</p><h3>${escapeHtml(answerReveal.answer)}</h3><p>${answerReveal.hostAwarded ? `${escapeHtml(answerReveal.participantName)} received ${answerReveal.points} points (+$${answerReveal.points} to their balance).` : `${escapeHtml(answerReveal.participantName)} ${answerReveal.correct ? "earned" : "lost"} ${Math.abs(answerReveal.points)} points (${answerReveal.points >= 0 ? "+" : "−"}$${Math.abs(answerReveal.points)} to their balance).`}</p>${answerReveal.penaltyParticipantNames?.length ? `<p>${answerReveal.penaltyParticipantNames.map(escapeHtml).join(", ")} lost ${answerReveal.penaltyPoints} points for incorrect answers.</p>` : ""}</section>` : "";
  const scoreTable = `<div class="jeopardy-scores"><h3>Scores</h3>${jeopardy?.scores.map((entry) => `<div class="jeopardy-score-row"><span>${escapeHtml(entry.name)}</span><strong>${entry.score}</strong></div>`).join("") || ""}</div>`;
  const board = `<div class="jeopardy-board" aria-label="Jeopardy question board">
    ${jeopardy?.categories.map((category) => `<div class="jeopardy-category">${escapeHtml(category.name)}</div>`).join("") || ""}
    ${[20, 40, 60, 80, 100].flatMap((value) => jeopardy?.categories.map((category) => {
      const tile = category.questions.find((entry) => entry.value === value);
      if (!tile) return "<div></div>";
      if (isAdmin) return `<button class="jeopardy-cell ${tile.used ? "used" : ""} ${tile.active ? "selected" : ""}" type="button" data-jeopardy-question="${escapeHtml(tile.id)}" ${tile.used || question ? "disabled" : ""}>${tile.used ? "✓" : `$${value}`}</button>`;
      return `<div class="jeopardy-cell ${tile.used ? "used" : ""} ${tile.active ? "selected" : ""}">${tile.used ? "✓" : `$${value}`}</div>`;
    }) || []).join("")}
  </div>`;
  const answerStatus = !question ? `<p class="muted">${isAdmin ? "Pick a question tile to show the clue to everyone." : "Wait for the admin to pick a clue."}</p>` : `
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
      ${isAdmin && jeopardy.status === "bonus_ready" ? `<button class="button full" id="jeopardy-reveal-bonus" type="button">Reveal bonus question</button>` : ""}
      ${isAdmin && jeopardy.status === "bonus_ready" ? `<button class="button secondary full" id="jeopardy-skip-bonus" type="button">Skip bonus and keep ${question.value} points</button>` : ""}
      ${bonusJudgementButtons}
      ${isAdmin && jeopardy.buzzedParticipantName ? `<div class="jeopardy-judge"><button class="button" type="button" data-jeopardy-judge="true">Correct</button><button class="button danger" type="button" data-jeopardy-judge="false">Incorrect</button></div>` : ""}
      ${isAdmin && !jeopardy.buzzedParticipantName && jeopardy.status !== "bonus_ready" && jeopardy.status !== "bonus_clue" ? `<button class="button secondary full" id="jeopardy-skip" type="button">Skip this clue</button>` : ""}
      ${!isAdmin && jeopardy.canBuzz ? `<button class="button jeopardy-buzz" id="jeopardy-buzz" type="button">BUZZ IN</button>` : ""}
    </section>`;
  return `
    <section class="card jeopardy-card">
      <p class="eyebrow">Round 1 complete Â· Intermission</p>
      <h2>Jeopardy</h2>
      <p class="muted">${isAdmin ? `Pick a clue. The first participant to buzz will appear here.${jeopardy.hostName ? ` ${escapeHtml(jeopardy.hostName)} is hosting and receives unanswered points.` : ""}` : jeopardy.isHost ? "You are the Jeopardy host. You do not buzz in; unanswered points go to you." : "The first person to buzz in gets to answer."}</p>
      ${resultReveal}
      ${answerStatus}
      ${board}
      ${scoreTable}
      ${isAdmin ? `<p class="notice">${jeopardy.remainingQuestionCount} question${jeopardy.remainingQuestionCount === 1 ? "" : "s"} left.</p><button class="button full" id="continue-round-two" type="button" ${question ? "disabled" : ""}>Finish Jeopardy and continue to Round 2</button><button class="button danger full" id="jeopardy-reset-game" type="button">Reset game</button>` : `<p class="notice">Scores are just for Jeopardy and donâ€™t change auction balances.</p>`}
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
  const roundAction = isAdmin && ["lost", "won"].includes(mindGame.status)
    ? `<button class="button" id="mind-reset-game" type="button">Start a new Mind game</button>`
    : isAdmin && mindGame.canStartRound
    ? `<button class="button" id="mind-start-round" type="button">Deal round ${mindGame.round + 1}</button>`
    : isAdmin && mindGame.status === "active"
      ? `<p class="notice">The next round deals automatically after everyone plays all their cards in order.</p>`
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
  return `<main class="mind-game-layout"><section class="card mind-game-card"><div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / The Mind</span></div><div class="mind-game-heading"><div><p class="eyebrow">Mini games · The Mind</p><h2>The Mind</h2><p class="muted">${escapeHtml(statusText)}</p><p class="subtle">Numbers range from 1 to ${mindGame.maxNumber}. The range grows by 20 for each player above four; a dealt number is never reused during this game.</p></div>${roundAction}</div><div class="mind-resource-bar"><span>Shared lives <strong>${mindGame.lives}/${mindGame.maxLives}</strong></span><span>Shared shuriken <strong>${mindGame.shurikens}/${mindGame.maxShurikens}</strong></span></div>${mindGame.roundNotice ? `<p class="notice mind-round-notice" role="status">${escapeHtml(mindGame.roundNotice)}</p>` : ""}<div class="mind-admin-stage">${newestCard}<div class="mind-progress"><h3>Cards remaining</h3>${progress}</div></div><section class="mind-history-section"><p class="eyebrow">Cards played</p>${playHistory}</section></section>${hand}</main>`;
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

function renderWerewolfVoicePicker(aiVoiceConfigured) {
  const aiStatus = aiVoiceConfigured
    ? `<p class="success">Gemini AI narrator · Algenib</p>`
    : `<p class="notice">Gemini Algenib is not configured. Set GEMINI_API_KEY on the host to enable it; the host browser voice will be used meanwhile.</p>`;
  if (!window.speechSynthesis) return `${aiStatus}<p class="subtle">Speech voices are unavailable in this browser.</p>`;
  const voices = getWerewolfVoices();
  return `${aiStatus}<label class="field werewolf-voice-picker" for="werewolf-voice-select">Fallback browser voice<select id="werewolf-voice-select"><option value="">Default voice</option>${voices.map((voice) => {
    const key = werewolfVoiceKey(voice);
    return `<option value="${escapeHtml(key)}" ${werewolfVoicePreference === key ? "selected" : ""}>${escapeHtml(voice.name)} · ${escapeHtml(voice.lang)}${voice.default ? " · default" : ""}</option>`;
  }).join("")}</select></label>`;
}

function stopWerewolfAudio() {
  werewolfNarrationController?.abort();
  werewolfNarrationController = null;
  if (werewolfAudioElement) {
    werewolfAudioElement.pause();
    werewolfAudioElement.currentTime = 0;
    werewolfAudioElement = null;
  }
  werewolfAudioCleanup?.();
  werewolfAudioCleanup = null;
}

async function playGeminiAlgenib(text, style) {
  const controller = new AbortController();
  werewolfNarrationController = controller;
  const timeout = setTimeout(() => controller.abort(), 65_000);
  try {
    const response = await fetch("/api/admin/minigames/werewolf/narrate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      body: JSON.stringify({ text, style }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Gemini narration is unavailable.");
    }
    const audioUrl = URL.createObjectURL(await response.blob());
    try {
      await new Promise((resolve, reject) => {
        const audio = new Audio(audioUrl);
        werewolfAudioElement = audio;
        const finish = (error) => {
          URL.revokeObjectURL(audioUrl);
          if (werewolfAudioElement === audio) werewolfAudioElement = null;
          werewolfAudioCleanup = null;
          if (error) reject(error);
          else resolve();
        };
        werewolfAudioCleanup = () => finish();
        audio.onended = () => finish();
        audio.onerror = () => finish(new Error("The browser could not play the Algenib narration."));
        audio.play().catch(finish);
      });
    } finally {
      URL.revokeObjectURL(audioUrl);
    }
  } finally {
    clearTimeout(timeout);
    if (werewolfNarrationController === controller) werewolfNarrationController = null;
  }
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
    utterance.onend = resolve;
    utterance.onerror = resolve;
    window.speechSynthesis.speak(utterance);
  });
}

async function speakWerewolfLine(text, style = "calm") {
  if (!werewolfNarrationEnabled) return;
  if (werewolfAiVoiceAvailable) {
    try {
      await playGeminiAlgenib(text, style);
      return;
    } catch (error) {
      if (!werewolfNarrationEnabled) return;
      latestNotice = { message: `Gemini narration failed; using the browser voice. ${error.message}`, kind: "notice" };
    }
  }
  if (werewolfNarrationEnabled) await speakLocalWerewolfLine(text, style);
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
      speakWerewolfLine(ending, "dramatic");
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
      "mixed",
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
  if (werewolfSpeechWatchdog) clearTimeout(werewolfSpeechWatchdog);
  werewolfAdvanceTimer = null;
  werewolfCountdownInterval = null;
  werewolfSpeechWatchdog = null;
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
  if (!werewolfNarrationEnabled) {
    startWerewolfActionWindow(stepKey);
    return;
  }
  werewolfNarrationPending = true;
  const narration = `Everyone, keep your eyes closed. ${werewolfNarrationLines[step.role] || `${step.name}, wake up and take your turn.`} Everyone, close your eyes again.`;
  werewolfSpeechWatchdog = setTimeout(() => startWerewolfActionWindow(stepKey), 40_000);
  speakWerewolfLine(narration, "calm")
    .then(() => startWerewolfActionWindow(stepKey))
    .catch((error) => {
      latestNotice = { message: error.message, kind: "error" };
      startWerewolfActionWindow(stepKey);
    });
  updateWerewolfCountdown();
}

function wireWerewolfAutomation(werewolf) {
  const toggle = document.querySelector("#werewolf-voice-toggle");
  if (toggle) toggle.textContent = werewolfNarrationEnabled ? "Mute voice narration" : "Turn on voice narration";
  toggle?.addEventListener("click", () => {
    werewolfNarrationEnabled = !werewolfNarrationEnabled;
    if (!werewolfNarrationEnabled) {
      stopWerewolfAudio();
      window.speechSynthesis?.cancel();
      const step = werewolf.step;
      if (step) startWerewolfActionWindow(`${step.night}:${step.role}`);
    }
    if (toggle.isConnected) toggle.textContent = werewolfNarrationEnabled ? "Mute voice narration" : "Turn on voice narration";
  });

  if (werewolf.status !== "night") {
    clearWerewolfAutomationTimers();
    if (werewolfAutomationKey) {
      stopWerewolfAudio();
      window.speechSynthesis?.cancel();
    }
    werewolfAutomationKey = null;
    werewolfAdvancePending = false;
    werewolfNarrationPending = false;
    return;
  }
  if (werewolf.step) startWerewolfNarration(werewolf.step);
  else updateWerewolfCountdown();
}

function renderWerewolfAdmin(werewolf, participants, aiVoiceConfigured = false) {
  werewolfAiVoiceAvailable = aiVoiceConfigured;
  let body = "";
  if (werewolf.status === "setup") {
    body = renderWerewolfSetup(werewolf, participants);
  } else if (werewolf.status === "night") {
    const step = werewolf.step;
    const order = ["Doppelganger", "Knight", "Werewolf", "Henchman", "Vampire", "Seer", "Mason", "Couple", "Troublemaker", "Robber"];
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Night ${werewolf.night} · Automatic narration</p><h2>${step ? `${escapeHtml(step.name)} wakes` : "Night actions"}</h2><p class="muted">${step ? `${step.actors.length ? `Waiting for: ${step.actors.map(escapeHtml).join(", ")}.` : "No active players have this role."} ${step.requiredCount ? `${step.submittedCount}/${step.requiredCount} actions submitted.` : ""}` : "All night roles have acted."}</p><p class="notice" id="werewolf-countdown" role="status" aria-live="polite">Starting narration…</p><p class="subtle">Each role gets a 5 second action window after its spoken prompt. The game advances automatically; actions not submitted in time are skipped. Keep this host page open during Werewolf.</p><button class="button secondary small" id="werewolf-voice-toggle" type="button">Mute voice narration</button>${renderWerewolfVoicePicker(aiVoiceConfigured)}<ol class="werewolf-order">${order.map((name) => `<li class="${step?.name === name ? "current" : ""}">${name}</li>`).join("")}</ol><div class="werewolf-public-log">${renderWerewolfPublicLog(werewolf)}</div><details class="werewolf-moderator-details"><summary>Role key</summary>${renderWerewolfAssignments(werewolf.roleAssignments)}</details></section></main>`;
  } else if (werewolf.status === "day") {
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Day ${werewolf.night} · Discussion and vote</p><h2>Vote out one player</h2><p class="muted">${werewolf.votesSubmitted} of ${werewolf.votesRequired} living players have voted. The Mayor's vote counts twice. If anyone is still missing a vote when time expires, the vote is skipped.</p><p class="notice" id="werewolf-discussion-countdown" role="status">Discussion time remaining: ${werewolfDiscussionTimeText(werewolf.discussionEndsAt)}</p>${renderWerewolfVoicePicker(aiVoiceConfigured)}<div class="werewolf-alive-list">${werewolf.alivePlayers.map((player) => `<span>${escapeHtml(player.name)}</span>`).join("")}</div>${renderWerewolfPublicLog(werewolf)}<details class="werewolf-moderator-details"><summary>Role key</summary>${renderWerewolfAssignments(werewolf.roleAssignments)}</details></section></main>`;
  } else if (werewolf.status === "hunter") {
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Hunter's last shot</p><h2>Waiting for the Hunter</h2><p class="muted">The voted-out Hunter chooses one living player on their own screen.</p>${renderWerewolfPublicLog(werewolf)}</section></main>`;
  } else if (werewolf.status === "finished") {
    const originalVampireWinners = werewolf.winner === "Vampires" ? `<p class="success">Original Vampire winner: ${werewolf.winnerPlayers.map((player) => escapeHtml(player.name)).join(", ") || "none"}. Players turned by a bite do not win.</p>` : "";
    body = `<main class="werewolf-layout"><section class="card werewolf-card"><p class="eyebrow">Werewolf · Game over</p><h2>${escapeHtml(werewolf.winner)} ${werewolf.winner === "Village" ? "wins" : "win"}</h2><p class="muted">${escapeHtml(werewolf.outcome)}</p>${originalVampireWinners}${renderWerewolfPublicLog(werewolf)}${renderWerewolfAssignments(werewolf.roleAssignments)}<h3>Center cards</h3><div class="werewolf-center-cards werewolf-center-reveal">${werewolf.centerCards.map((card) => `<span>${escapeHtml(card.roleName)}</span>`).join("")}</div><button class="button full" id="werewolf-reset" type="button">Set up another game</button></section></main>`;
  }
  return `<div class="mind-game-toolbar"><button class="button secondary small" id="mini-games-list" type="button">All mini games</button><span class="subtle">Mini games / Werewolf</span></div>${body}`;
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
  document.querySelector("#werewolf-start")?.addEventListener("click", (event) =>
    send(event.currentTarget, "/api/admin/minigames/werewolf/start", {}));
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

function wireJeopardyAdminActions(jeopardy) {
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
    performAction(button, "/api/admin/jeopardy/select", { questionId: button.dataset.jeopardyQuestion })));
  document.querySelectorAll("[data-jeopardy-judge]").forEach((button) => button.addEventListener("click", () =>
    performAction(button, "/api/admin/jeopardy/judge", { correct: button.dataset.jeopardyJudge === "true" })));
  document.querySelector("#jeopardy-bonus-correct")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, "/api/admin/jeopardy/judge", { correct: true }));
  document.querySelector("#jeopardy-bonus-incorrect")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, "/api/admin/jeopardy/judge", { correct: false }));
  document.querySelector("#jeopardy-reveal-bonus")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, "/api/admin/jeopardy/bonus"));
  document.querySelector("#jeopardy-skip-bonus")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, "/api/admin/jeopardy/skip-bonus"));
  document.querySelector("#jeopardy-skip")?.addEventListener("click", (event) =>
    performAction(event.currentTarget, "/api/admin/jeopardy/skip"));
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
  const participant = state.participant;
  const notice = noticeHtml();
  const gameStarted = !state.canEditProfile;
  const showProfileForm = !gameStarted && (!participant.profileComplete || profileFormOpen);
  if (currentView === "minigames") {
    if (!selectedMiniGame) {
      app.innerHTML = `${topbar("Participant")}${notice}<section class="player-hero"><div><p class="eyebrow">Welcome to the mini games</p><h2>${escapeHtml(participant.name)}</h2><p class="muted">Choose a game from the library.</p></div><div class="player-balance"><span class="muted">Available money</span><strong>$${participant.balance.toLocaleString()}</strong></div></section>${renderMiniGamesHub(state.mindGame, state.werewolf)}`;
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
            ? `You played ${result.result.number} while ${result.result.missedNumber} was still waiting. The group lost one life; ${result.mindGame.lives} remain.${result.mindGame.status === "lost" ? " The group is out of lives and the game is over." : " Lower skipped cards were discarded."}`
            : result.result.nextRound
              ? `Round ${result.result.completedRound} cleared. Round ${result.result.nextRound} starts now.`
              : result.result.completedRound
                ? `Round ${result.result.completedRound} cleared. The group wins!`
                : `You played ${result.result.number}.`,
          kind: result.result.missedNumber ? result.mindGame.status === "lost" ? "error" : "notice" : "success",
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
      ${renderJeopardyIntermission(false, state.jeopardy)}`;
    wireSignOut();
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
      renderAdmin(state);
    } else {
      const state = await api("/api/player/state");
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



