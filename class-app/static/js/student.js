const socket = io();
const CLASS_ID = window.CLASS_ID;

const urlParams = new URLSearchParams(window.location.search);
let studentName = urlParams.get("name");
const studentPassword = urlParams.get("password") || "";

let pc = null;
let teacherSid = null;
let handRaised = false;
let chatEnabled = true;

if (!studentName || !studentName.trim()) {
  studentName = prompt("نام شما برای ورود به کلاس:") || "دانش‌آموز";
}

socket.on("connect_error", () => {
  showToast("⚠️ اتصال به سرور قطع شده. در حال تلاش مجدد...", 4000);
});

socket.on("connect", () => {
  socket.emit("join_class", { class_id: CLASS_ID, name: studentName, password: studentPassword });
});

socket.on("joined_class", (data) => {
  document.getElementById("joinOverlay").classList.add("hidden");
  document.getElementById("classTitleText").textContent = data.title + " — " + data.teacher_name;
  teacherSid = data.teacher_sid;
  chatEnabled = !!data.settings.chat_enabled;
  updateChatAvailability();
  data.messages.forEach(renderMessage);
  showToast("با موفقیت وارد کلاس شدید 🎉");
});

socket.on("join_error", (data) => {
  document.getElementById("joinSpinner").classList.add("hidden");
  document.getElementById("joinStatusText").classList.add("hidden");
  document.getElementById("joinErrorBox").classList.remove("hidden");
  document.getElementById("joinErrorText").textContent = data.message;
});

socket.on("participants_update", (list) => {
  document.getElementById("peopleCountPill").textContent = `${list.length} نفر آنلاین`;
  const me = list.find((p) => p.sid === socket.id);
  if (me) handRaised = me.hand_raised;
});

// ---------------- دریافت ویدیو (WebRTC Receiver) ----------------
socket.on("webrtc_offer", async (data) => {
  teacherSid = data.from_sid;
  pc = new RTCPeerConnection(ICE_SERVERS);

  pc.ontrack = (event) => {
    const video = document.getElementById("remoteVideo");
    video.srcObject = event.streams[0];
    video.classList.remove("hidden");
    document.getElementById("videoPlaceholder").classList.add("hidden");
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit("webrtc_ice", { to_sid: teacherSid, candidate: event.candidate });
    }
  };

  await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit("webrtc_answer", { to_sid: teacherSid, answer });
});

socket.on("webrtc_ice", async (data) => {
  if (pc && data.candidate) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (e) {}
  }
});

// ---------------- گفتگو ----------------
function renderMessage(msg) {
  const wrap = document.getElementById("chatMessages");
  const div = document.createElement("div");
  div.className = "msg" + (msg.role === "teacher" ? " teacher-msg" : "");
  div.id = "msg-" + msg.id;
  div.innerHTML = `
    <div class="msg-head"><span class="name">${escapeHtml(msg.name)}${msg.role === "teacher" ? " (معلم)" : ""}</span><span>${msg.time}</span></div>
    <div class="msg-text">${escapeHtml(msg.text)}</div>`;
  wrap.appendChild(div);
  wrap.scrollTop = wrap.scrollHeight;
}

socket.on("new_message", renderMessage);

socket.on("message_deleted", (data) => {
  const el = document.getElementById("msg-" + data.id);
  if (el) el.remove();
});

socket.on("chat_cleared", () => {
  document.getElementById("chatMessages").innerHTML = "";
});

socket.on("chat_error", (data) => showToast(data.message));

function sendChatMessage() {
  if (!chatEnabled) {
    showToast("ارسال پیام توسط معلم غیرفعال شده است.");
    return;
  }
  const input = document.getElementById("chatInput");
  const text = input.value.trim();
  if (!text) return;
  socket.emit("chat_message", { text });
  input.value = "";
}

socket.on("setting_changed", (data) => {
  if (data.key === "chat_enabled") {
    chatEnabled = data.value;
    updateChatAvailability();
  }
});

function updateChatAvailability() {
  document.getElementById("chatInputRow").classList.toggle("hidden", !chatEnabled);
  document.getElementById("chatDisabledNote").classList.toggle("hidden", chatEnabled);
}

// ---------------- دست بلند کردن ----------------
function toggleHand() {
  handRaised = !handRaised;
  const btn = document.getElementById("handBtn");
  btn.classList.toggle("off", handRaised);
  socket.emit(handRaised ? "raise_hand" : "lower_hand");
  showToast(handRaised ? "دست شما بلند شد ✋" : "دست شما پایین آمد");
}

// ---------------- واکنش‌ها ----------------
function sendReaction(emoji) {
  socket.emit("send_reaction", { emoji });
}

socket.on("reaction", (data) => {
  const box = document.getElementById("videoBox");
  const el = document.createElement("div");
  el.className = "reaction-fly";
  el.style.left = 20 + Math.random() * 60 + "%";
  el.textContent = data.emoji;
  box.appendChild(el);
  setTimeout(() => el.remove(), 2300);
});

// ---------------- اتفاقات پایانی ----------------
socket.on("kicked", () => {
  alert("شما توسط معلم از کلاس اخراج شدید.");
  window.location.href = "/";
});

socket.on("class_ended", () => {
  alert("کلاس توسط معلم پایان یافت.");
  window.location.href = "/";
});

function leaveClass() {
  if (confirm("آیا می‌خواهید از کلاس خارج شوید؟")) {
    socket.emit("leave_class");
    window.location.href = "/";
  }
}
