/**
 * Checkers - DOM Rendering
 *
 * Multi-module system setup + subscribe/render pattern.
 * Thin UI layer: reads facts/derivations, builds DOM, wires click handlers.
 *
 * AI mode uses all 12 directive/ai adapter features:
 * orchestrator, memory, guardrails, circuit breaker, cost tracking,
 * streaming, multi-agent, communication bus, semantic cache, observability, OTLP.
 */

import type { DashboardData } from "@directive-run/ai";
import { createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { devtoolsPlugin } from "@directive-run/core/plugins";
import { trace } from "@directive-run/core/trace";
import { el } from "@directive-run/el";
import { createCheckersAI } from "./ai-orchestrator.js";
import { checkersChat } from "./chat.js";
import { getApiKey, setApiKey } from "./claude-adapter.js";
import { checkersGame } from "./game.js";
import type { Board, Player } from "./rules.js";
import { getAllValidMoves, toRowCol } from "./rules.js";

// ============================================================================
// System (multi-module)
// ============================================================================

const system = createSystem({
  modules: { game: checkersGame, chat: checkersChat },
  history: history({ maxSnapshots: 200 }),
  trace: trace(),
  plugins: [devtoolsPlugin({ name: "checkers" })],
});
system.start();

// ============================================================================
// AI
// ============================================================================

const checkersAI = createCheckersAI();

/** Sync AI adapter state -> directive system */
function syncAI(): void {
  const state = checkersAI.getState();
  system.events.chat.updateAIState({
    totalTokens: state.totalTokens,
    estimatedCost: state.estimatedCost,
    circuitState: state.circuitState,
  });
  system.events.chat.updateCacheStats({
    hitRate: state.cacheStats.hitRate,
    entries: state.cacheStats.totalEntries,
  });
}

// ============================================================================
// DOM References
// ============================================================================

const undoBtn = document.getElementById(
  "checkers-undo-btn",
) as HTMLButtonElement;
const redoBtn = document.getElementById(
  "checkers-redo-btn",
) as HTMLButtonElement;
const boardEl = document.getElementById("checkers-board")!;
const messageEl = document.getElementById("checkers-message")!;
const currentPlayerEl = document.getElementById("checkers-current-player")!;
const playerDotEl = document.getElementById("checkers-player-dot")!;
const scoreEl = document.getElementById("checkers-score")!;
const movesEl = document.getElementById("checkers-moves")!;
const capturedRedEl = document.getElementById("checkers-captured-red")!;
const capturedBlackEl = document.getElementById("checkers-captured-black")!;
const modalEl = document.getElementById("checkers-game-over-modal")!;
const modalMessageEl = document.getElementById("checkers-modal-message")!;
const mode2pBtn = document.getElementById("checkers-mode-2p")!;
const modeComputerBtn = document.getElementById("checkers-mode-computer")!;
const modeAiBtn = document.getElementById("checkers-mode-ai")!;
const chatPanel = document.getElementById("checkers-chat-panel")!;
const chatMessages = document.getElementById("checkers-chat-messages")!;
const apiKeySection = document.getElementById("checkers-api-key-section")!;
const apiKeyInput = document.getElementById(
  "checkers-api-key-input",
) as HTMLInputElement;
const apiKeySaveBtn = document.getElementById("checkers-api-key-save")!;
const chatInput = document.getElementById(
  "checkers-chat-input",
) as HTMLInputElement;
const chatSendBtn = document.getElementById("checkers-chat-send")!;
const tokenCountEl = document.getElementById("checkers-token-count");
const circuitDotEl = document.getElementById("checkers-circuit-dot");
const aiInfoEl = document.getElementById("checkers-ai-info");
const dashboardPanel = document.getElementById("checkers-ai-dashboard")!;
const dashboardToggle = document.getElementById("checkers-dashboard-toggle")!;
const dashboardArrow = document.getElementById("checkers-dashboard-arrow")!;
const dashboardContent = document.getElementById("checkers-dashboard-content")!;

let aiTimeoutId: ReturnType<typeof setTimeout> | null = null;
let dashboardIntervalId: ReturnType<typeof setInterval> | null = null;
let dashboardOpen = false;

// ============================================================================
// Dashboard Renderer (uses checkersAI.obs escape hatch)
// ============================================================================

function renderDashboard(container: HTMLElement): void {
  const obs = checkersAI.observability;
  if (!obs) {
    container.replaceChildren(el("div", "Observability not available"));

    return;
  }

  const data: DashboardData = obs.getDashboard();
  const health = obs.getHealthStatus();
  const s = data.summary;

  const errorRatePct = (s.errorRate * 100).toFixed(1);
  const avgLatency = s.avgLatency.toFixed(0);
  const cost = s.totalCost.toFixed(4);
  const uptime = Math.floor(data.service.uptime / 1000);

  const metricCards = [
    { value: String(s.totalRequests), label: "Requests" },
    { value: String(s.totalErrors), label: `Errors (${errorRatePct}%)` },
    { value: `${avgLatency}ms`, label: "Avg Latency" },
    { value: String(s.totalTokens), label: "Tokens" },
    { value: `$${cost}`, label: "Cost" },
    { value: `${uptime}s`, label: "Uptime" },
  ];

  const tracesSection =
    data.traces.length > 0
      ? el(
          "div",
          { className: "traces-section" },
          el("div", { className: "traces-title" }, "Recent Traces"),
          ...data.traces
            .slice(-5)
            .reverse()
            .map((t) =>
              el(
                "div",
                { className: "trace-item" },
                el("span", { className: "trace-op" }, t.operationName),
                el(
                  "span",
                  { className: "trace-duration" },
                  `${t.duration ?? "..."}ms`,
                ),
                el("span", { className: `trace-status ${t.status}` }, t.status),
              ),
            ),
        )
      : null;

  const alertsSection =
    data.alerts.length > 0
      ? el(
          "div",
          { className: "alerts-section" },
          el("div", { className: "traces-title" }, "Alerts"),
          ...data.alerts
            .slice(-3)
            .map((a) => el("div", { className: "alert-item" }, a.message)),
        )
      : null;

  const children: (HTMLElement | null)[] = [
    el(
      "div",
      { className: "dashboard-header" },
      el("span", "AI Dashboard"),
      el(
        "span",
        {
          className: `health-badge ${health.healthy ? "healthy" : "unhealthy"}`,
        },
        health.healthy ? "Healthy" : "Degraded",
      ),
    ),
    el(
      "div",
      { className: "metrics-grid" },
      ...metricCards.map((m) =>
        el(
          "div",
          { className: "metric-card" },
          el("div", { className: "metric-value" }, m.value),
          el("div", { className: "metric-label" }, m.label),
        ),
      ),
    ),
    tracesSection,
    alertsSection,
  ];

  container.replaceChildren(
    ...children.filter((c): c is HTMLElement => c !== null),
  );
}

// ============================================================================
// Claude Move Description Helper
// ============================================================================

let lastHumanMoveDesc: string | undefined;

function describeMoveForClaude(
  from: number,
  to: number,
  captured: boolean,
): string {
  const [fr, fc] = toRowCol(from);
  const [tr, tc] = toRowCol(to);
  const captureStr = captured ? " (captured a piece)" : "";

  return `Moved from (${fr},${fc}) to (${tr},${tc})${captureStr}`;
}

// ============================================================================
// AI Turn Handler
// ============================================================================

let aiTurnPending = false;

async function handleAITurn() {
  const board = system.facts.game.board;
  const currentPlayer = system.facts.game.currentPlayer;
  const gameMode = system.facts.game.gameMode;
  const aiPlayer = system.facts.game.aiPlayer;
  const gameOver = system.facts.game.gameOver;

  if (
    gameMode !== "ai" ||
    currentPlayer !== aiPlayer ||
    gameOver ||
    aiTurnPending
  ) {
    return;
  }

  aiTurnPending = true;
  system.events.chat.setThinking({ thinking: true });

  const legalMoves = getAllValidMoves(board, aiPlayer);
  const result = await checkersAI.requestMove(
    board,
    aiPlayer,
    legalMoves,
    lastHumanMoveDesc,
  );
  lastHumanMoveDesc = undefined;

  system.events.chat.setThinking({ thinking: false });

  // Cache hit notification
  if (result.isCached) {
    system.events.chat.addMessage({
      message: { sender: "system", text: "Instant response — cached!" },
    });
  }

  if (result.isLocalFallback) {
    system.events.chat.addMessage({
      message: { sender: "system", text: result.chat },
    });
  } else {
    system.events.chat.addMessage({
      message: {
        sender: "claude",
        text: result.chat,
        reasoning: result.reasoning,
        analysis: result.analysis ?? undefined,
      },
    });
  }

  // Update analysis display
  if (result.analysis) {
    system.events.chat.setAnalysis({ text: result.analysis });
  }

  if (result.from >= 0 && result.to >= 0) {
    system.events.game.claudeMove({ from: result.from, to: result.to });
  }

  // Sync AI state -> directive system
  syncAI();

  aiTurnPending = false;
}

// ============================================================================
// Track Human Moves (for Claude context)
// ============================================================================

let prevPlayer: Player | null = null;
let prevBoard: Board | null = null;

function trackHumanMove() {
  const currentPlayer = system.facts.game.currentPlayer;
  const gameMode = system.facts.game.gameMode;
  const aiPlayer = system.facts.game.aiPlayer;
  const board = system.facts.game.board;

  if (
    gameMode === "ai" &&
    currentPlayer === aiPlayer &&
    prevPlayer !== aiPlayer &&
    prevBoard
  ) {
    let fromIdx = -1;
    let toIdx = -1;
    let captured = false;

    for (let i = 0; i < 64; i++) {
      const prev = prevBoard[i];
      const curr = board[i];
      if (prev && !curr && prev.player !== aiPlayer) fromIdx = i;
      if (!prevBoard[i] && curr && curr.player !== aiPlayer) toIdx = i;
      if (prev && !curr && prev.player === aiPlayer) captured = true;
    }

    if (fromIdx >= 0 && toIdx >= 0) {
      lastHumanMoveDesc = describeMoveForClaude(fromIdx, toIdx, captured);
    }
  }

  prevPlayer = currentPlayer;
  prevBoard = [...board];
}

// ============================================================================
// Render
// ============================================================================

function render() {
  const board = system.facts.game.board;
  const currentPlayer = system.facts.game.currentPlayer;
  const selectedIndex = system.facts.game.selectedIndex;
  const gameOver = system.facts.game.gameOver;
  const winner = system.facts.game.winner;
  const moveCount = system.facts.game.moveCount;
  const capturedCount = system.facts.game.capturedCount;
  const message = system.facts.game.message;
  const gameMode = system.facts.game.gameMode;
  const aiPlayer = system.facts.game.aiPlayer;

  const highlightSquares = system.derive.game.highlightSquares;
  const selectableSquares = system.derive.game.selectableSquares;
  const score = system.derive.game.score;

  // AI state
  const totalTokens = system.facts.chat.totalTokens;
  const estimatedCost = system.facts.chat.estimatedCost;
  const circuitState = system.facts.chat.circuitState;

  // Undo/redo button state
  const dbg = system.history;
  if (dbg) {
    undoBtn.disabled = dbg.currentIndex <= 0;
    redoBtn.disabled = dbg.currentIndex >= dbg.snapshots.length - 1;
  }

  // Stats
  currentPlayerEl.textContent = currentPlayer;
  playerDotEl.className = `player-dot ${currentPlayer}`;
  scoreEl.textContent = score;
  movesEl.textContent = String(moveCount);
  capturedRedEl.textContent = String(capturedCount.red);
  capturedBlackEl.textContent = String(capturedCount.black);
  messageEl.textContent = message;

  // Token count display
  if (tokenCountEl) {
    tokenCountEl.textContent =
      totalTokens > 0 ? `${totalTokens} ($${estimatedCost.toFixed(4)})` : "0";
  }

  // Circuit breaker indicator
  if (circuitDotEl) {
    circuitDotEl.className = `circuit-dot ${circuitState.toLowerCase()}`;
    circuitDotEl.title = `Circuit: ${circuitState}`;
  }

  // Board
  const squares: HTMLElement[] = [];
  const highlightSet = new Set(highlightSquares);
  const selectableSet = new Set(selectableSquares);

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const index = row * 8 + col;
      const isDark = (row + col) % 2 === 1;
      const piece = board[index];

      const classes = ["square", isDark ? "dark" : "light"];

      if (isDark) {
        if (index === selectedIndex) classes.push("selected");
        if (highlightSet.has(index)) classes.push("highlight");
        if (selectableSet.has(index) && !gameOver) classes.push("selectable");
      }

      const children: HTMLElement[] = [];
      if (piece) {
        children.push(
          el("div", {
            className: `piece ${piece.player}${piece.king ? " king" : ""}`,
          }),
        );
      }

      const square = el("div", { className: classes.join(" ") }, ...children);
      square.dataset.testid = `checkers-square-${index}`;

      if (isDark) {
        square.addEventListener("click", () => {
          system.events.game.clickSquare({ index });
        });
      }

      squares.push(square);
    }
  }
  boardEl.replaceChildren(...squares);

  // Game over modal
  if (gameOver && winner) {
    modalMessageEl.textContent = `${winner.charAt(0).toUpperCase() + winner.slice(1)} wins!`;
    modalEl.classList.remove("hidden");
  } else {
    modalEl.classList.add("hidden");
  }

  // Mode toggle button styling
  mode2pBtn.classList.toggle("active", gameMode === "2player");
  modeComputerBtn.classList.toggle("active", gameMode === "computer");
  modeAiBtn.classList.toggle("active", gameMode === "ai");

  // Show/hide chat panel, API key section, AI info, and dashboard
  chatPanel.classList.toggle("hidden", gameMode !== "ai");
  apiKeySection.classList.toggle("hidden", gameMode !== "ai");
  dashboardPanel.classList.toggle("hidden", gameMode !== "ai");
  if (aiInfoEl) aiInfoEl.style.display = gameMode === "ai" ? "" : "none";

  // Dashboard interval
  if (gameMode === "ai" && !dashboardIntervalId) {
    dashboardIntervalId = setInterval(() => {
      if (dashboardOpen) renderDashboard(dashboardContent);
    }, 2000);
  } else if (gameMode !== "ai" && dashboardIntervalId) {
    clearInterval(dashboardIntervalId);
    dashboardIntervalId = null;
  }

  // Computer AI turn scheduling
  if (aiTimeoutId !== null) {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = null;
  }
  if (gameMode === "computer" && currentPlayer === aiPlayer && !gameOver) {
    aiTimeoutId = setTimeout(() => {
      aiTimeoutId = null;
      system.events.game.aiMove();
    }, 400);
  }

  // Claude AI turn
  if (
    gameMode === "ai" &&
    currentPlayer === aiPlayer &&
    !gameOver &&
    !aiTurnPending
  ) {
    handleAITurn();
  }

  // Render chat
  renderChat();
}

// ============================================================================
// Chat Rendering
// ============================================================================

function renderChat() {
  const messages = system.facts.chat.messages;
  const thinking = system.facts.chat.thinking;
  const isStreaming = system.facts.chat.isStreaming;
  const streamingText = system.facts.chat.streamingText;

  const bubbles: HTMLElement[] = [];

  for (const msg of messages) {
    const children: HTMLElement[] = [
      el("div", { className: "chat-text" }, msg.text),
    ];

    if (msg.reasoning) {
      children.push(el("div", { className: "chat-reasoning" }, msg.reasoning));
    }

    if (msg.analysis) {
      const arrow = el("span", { className: "arrow" }, "\u25B6");
      const content = el(
        "div",
        { className: "analysis-content" },
        msg.analysis,
      );
      const toggle = el(
        "div",
        { className: "analysis-toggle" },
        arrow,
        " Strategic Analysis",
      );

      toggle.addEventListener("click", () => {
        const isOpen = content.classList.toggle("open");
        arrow.classList.toggle("open", isOpen);
      });

      children.push(
        el("div", { className: "analysis-section" }, toggle, content),
      );
    }

    bubbles.push(
      el("div", { className: `chat-bubble ${msg.sender}` }, ...children),
    );
  }

  // Streaming: show in-progress text with blinking cursor
  if (isStreaming && streamingText) {
    bubbles.push(
      el(
        "div",
        { className: "chat-bubble claude" },
        el("div", { className: "chat-text streaming-cursor" }, streamingText),
      ),
    );
  } else if (thinking) {
    bubbles.push(
      el(
        "div",
        { className: "chat-bubble claude thinking-bubble" },
        el(
          "span",
          { className: "thinking-dots" },
          el("span", "."),
          el("span", "."),
          el("span", "."),
        ),
      ),
    );
  }

  chatMessages.replaceChildren(...bubbles);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// ============================================================================
// Subscribe
// ============================================================================

const onUpdate = () => {
  trackHumanMove();
  render();
};
system.subscribeModule("game", onUpdate);
system.subscribeModule("chat", onUpdate);

// ============================================================================
// Controls
// ============================================================================

function resetAll() {
  aiTurnPending = false;
  checkersAI.reset();
  system.events.chat.clearChat();
}

document.getElementById("checkers-new-game")!.addEventListener("click", () => {
  resetAll();
  system.events.game.newGame();
});

document
  .getElementById("checkers-modal-new-game")!
  .addEventListener("click", () => {
    resetAll();
    system.events.game.newGame();
  });

mode2pBtn.addEventListener("click", () => {
  resetAll();
  system.events.game.setGameMode({ mode: "2player" });
});

modeComputerBtn.addEventListener("click", () => {
  resetAll();
  system.events.game.setGameMode({ mode: "computer" });
});

modeAiBtn.addEventListener("click", () => {
  resetAll();
  system.events.game.setGameMode({ mode: "ai" });
});

// API key save
apiKeySaveBtn.addEventListener("click", () => {
  const key = apiKeyInput.value.trim();
  if (key) {
    setApiKey(key);
    apiKeyInput.value = "";
    system.events.chat.addMessage({
      message: { sender: "system", text: "API key saved! Let's play." },
    });
  }
});

apiKeyInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") apiKeySaveBtn.click();
});

// Load saved API key indicator (server proxy provides fallback)
const savedKey = getApiKey();
if (savedKey) {
  apiKeyInput.placeholder = "Key saved — enter new to replace";
} else {
  apiKeyInput.placeholder = "Optional — server key used if empty";
}

// Chat input
function sendChat() {
  const text = chatInput.value.trim();
  if (!text || aiTurnPending) {
    return;
  }
  chatInput.value = "";
  system.events.chat.addMessage({ message: { sender: "user", text } });
  system.events.chat.startStream();

  checkersAI
    .sendChat(text, (token) => {
      // Streaming: append each token for live display
      system.events.chat.appendStreamToken({ token });
    })
    .then((reply) => {
      system.events.chat.finishStream({ finalText: reply ?? "" });
      if (reply) {
        system.events.chat.addMessage({
          message: { sender: "claude", text: reply },
        });
      } else {
        system.events.chat.addMessage({
          message: { sender: "system", text: "No response — check API key." },
        });
      }

      // Sync AI state -> directive system
      syncAI();
    })
    .catch((err) => {
      system.events.chat.finishStream({ finalText: "" });
      system.events.chat.addMessage({
        message: {
          sender: "system",
          text: `Error: ${err instanceof Error ? err.message : "Unknown error"}`,
        },
      });
    });
}

chatSendBtn.addEventListener("click", sendChat);
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChat();
});

// Dashboard toggle
dashboardToggle.addEventListener("click", () => {
  dashboardOpen = !dashboardOpen;
  dashboardArrow.classList.toggle("open", dashboardOpen);
  dashboardContent.classList.toggle("open", dashboardOpen);
  if (dashboardOpen) renderDashboard(dashboardContent);
});

// Undo/Redo
undoBtn.addEventListener("click", () => {
  aiTurnPending = false;
  system.history?.goBack();
  messageEl.textContent = "Undone.";
});

redoBtn.addEventListener("click", () => {
  system.history?.goForward();
  messageEl.textContent = "Redone.";
});

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "n") {
    e.preventDefault();
    resetAll();
    system.events.game.newGame();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "z") {
    e.preventDefault();
    if (e.shiftKey) {
      system.history?.goForward();
      messageEl.textContent = "Redone.";
    } else {
      aiTurnPending = false;
      system.history?.goBack();
      messageEl.textContent = "Undone.";
    }
  }
});

// ============================================================================
// Initial render
// ============================================================================

render();
