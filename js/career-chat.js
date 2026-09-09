/* ============================================================
   career-chat.js — floating "Career Guide" chatbot (student.html).
   Talks to the server-side /api/custom/career-chat route (see
   pb_hooks/main.pb.js), which is the only place the Anthropic API
   key lives. This file just manages the panel UI, keeps the
   conversation history, and renders replies.
   ============================================================ */

const CAREER_CHAT_HISTORY_CAP = 8; // keep last N turns client-side too, mirrors the server cap

function careerChatHistoryKey() {
  // PROFILE is set by student.js's init() before a user can realistically
  // reach the chat (it's a floating button on the already-authenticated
  // dashboard), so it's safe to read lazily here rather than at load time.
  return `chuvera_career_chat_${PROFILE?.$id || "anon"}`;
}

function loadCareerChatHistory() {
  try {
    const raw = sessionStorage.getItem(careerChatHistoryKey());
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCareerChatHistory(history) {
  try {
    sessionStorage.setItem(careerChatHistoryKey(), JSON.stringify(history.slice(-CAREER_CHAT_HISTORY_CAP)));
  } catch {
    // sessionStorage full/unavailable — chat still works, just won't
    // survive a reload. Not worth surfacing to the student.
  }
}

let CAREER_CHAT_HISTORY = [];
let CAREER_CHAT_OPEN = false;
let CAREER_CHAT_SENDING = false;

function careerChatMessageBubble(role, text) {
  const isUser = role === "user";
  return `
    <div class="flex ${isUser ? "justify-end" : "justify-start"}">
      <div class="max-w-[85%] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap leading-snug ${
        isUser ? "bg-forest-800 text-white rounded-br-sm" : "bg-mint-50 text-ink/80 rounded-bl-sm"
      }">${escapeHtml(text)}</div>
    </div>
  `;
}

function renderCareerChat() {
  const box = document.getElementById("career-chat-messages");
  if (CAREER_CHAT_HISTORY.length === 0) {
    box.innerHTML = `
      <div class="text-center text-xs text-ink/40 px-4 py-6">
        👋 Hi${PROFILE?.full_name ? " " + escapeHtml(PROFILE.full_name.split(" ")[0]) : ""}! I'm your Career Guide.
        Ask me about subject choices, study tips, or career paths —
        I keep to education and career topics only.
      </div>
    `;
    return;
  }
  box.innerHTML = CAREER_CHAT_HISTORY.map((t) => careerChatMessageBubble(t.role, t.content)).join("");
  box.scrollTop = box.scrollHeight;
}

function careerChatSetSending(sending) {
  CAREER_CHAT_SENDING = sending;
  document.getElementById("career-chat-send").disabled = sending;
  document.getElementById("career-chat-input").disabled = sending;
}

function careerChatShowTyping(show) {
  const existing = document.getElementById("career-chat-typing");
  if (existing) existing.remove();
  if (!show) return;
  const box = document.getElementById("career-chat-messages");
  const el = document.createElement("div");
  el.id = "career-chat-typing";
  el.className = "flex justify-start";
  el.innerHTML = `<div class="bg-mint-50 text-ink/40 rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs">Career Guide is typing…</div>`;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

async function sendCareerChatMessage(message) {
  CAREER_CHAT_HISTORY.push({ role: "user", content: message });
  renderCareerChat();
  saveCareerChatHistory(CAREER_CHAT_HISTORY);

  careerChatSetSending(true);
  careerChatShowTyping(true);

  try {
    const result = await pb.send("/api/custom/career-chat", {
      method: "POST",
      body: {
        message,
        // Send everything except the message we just pushed — the
        // server appends it itself as the latest user turn.
        history: CAREER_CHAT_HISTORY.slice(0, -1),
      },
    });
    if (result?.error) throw new Error(result.error);

    CAREER_CHAT_HISTORY.push({ role: "assistant", content: result.reply });
    saveCareerChatHistory(CAREER_CHAT_HISTORY);
  } catch (err) {
    const msg = err?.response?.error || err?.data?.error || err?.message || "Career Guide couldn't reply — please try again.";
    toast(msg, "error");
    // Don't leave a dangling user turn with no reply in the saved
    // history — drop it so a retry doesn't confuse the model with a
    // duplicate unanswered question.
    CAREER_CHAT_HISTORY.pop();
    saveCareerChatHistory(CAREER_CHAT_HISTORY);
  } finally {
    careerChatShowTyping(false);
    careerChatSetSending(false);
    renderCareerChat();
  }
}

function openCareerChat() {
  CAREER_CHAT_OPEN = true;
  const panel = document.getElementById("career-chat-panel");
  panel.classList.remove("hidden");
  panel.classList.add("flex");
  document.getElementById("career-chat-fab").classList.add("hidden");
  if (CAREER_CHAT_HISTORY.length === 0) CAREER_CHAT_HISTORY = loadCareerChatHistory();
  renderCareerChat();
  document.getElementById("career-chat-input").focus();
}

function closeCareerChat() {
  CAREER_CHAT_OPEN = false;
  const panel = document.getElementById("career-chat-panel");
  panel.classList.add("hidden");
  panel.classList.remove("flex");
  document.getElementById("career-chat-fab").classList.remove("hidden");
}

document.getElementById("career-chat-fab").addEventListener("click", openCareerChat);
document.getElementById("career-chat-close").addEventListener("click", closeCareerChat);

document.getElementById("career-chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (CAREER_CHAT_SENDING) return;
  const input = document.getElementById("career-chat-input");
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  input.style.height = "auto";
  sendCareerChatMessage(message);
});

// Enter sends, Shift+Enter inserts a newline — the input is a
// <textarea> so it can grow for longer questions without a fixed
// single-line cap.
const careerChatInputEl = document.getElementById("career-chat-input");
careerChatInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    document.getElementById("career-chat-form").requestSubmit();
  }
});
careerChatInputEl.addEventListener("input", () => {
  careerChatInputEl.style.height = "auto";
  careerChatInputEl.style.height = Math.min(careerChatInputEl.scrollHeight, 120) + "px";
});
