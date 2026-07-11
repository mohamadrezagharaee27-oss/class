const socket = io();
const CLASS_ID = window.CLASS_ID;
const teacherToken = sessionStorage.getItem("teacher_token_" + CLASS_ID);

let localStream = null;
let screenStream = null;
let isScreenSharing = false;
let peerConnections = {}; // sid -> RTCPeerConnection
let pendingViewers = [];
let classStartTime = null;
let timerInterval = null;

if (!teacherToken) {
  alert("دسترسی معلم برای این کلاس پیدا نشد. به صفحه اصلی برمی‌گردید.");
  window.location.href = "/";
}

socket.on("connect_error", () => {
  showToast("⚠️ اتصال به سرور قطع شده. در حال تلاش مجدد...", 4000);
});

socket.on("connect", () => {
  socket.emit("restore_teacher", { class_id: CLASS_ID, token: teacherToken });
});

socket.on("teacher_restore_error", (data) => {
  alert(data.message);
  window.location.href = "/";
});

socket.on("teacher_restored", (data) => {
  document.getElementById("classTitleText").textContent = data.title;
  document.getElementById("classCodeText").textContent = CLASS_ID;
  document.getElementById("visibilityBadge").textContent = data.is_public ? "🌐 عمومی" : "🔒 خصوصی";
  document.getElementById("chatEnabledToggle").checked = !!data.settings.chat_enabled;
  document.getElementById("lockClassToggle").checked = !!data.locked;
  document.getElementById("lockedBadge").classList.toggle("hidden", !data.locked);

  data.messages.forEach(renderMessage);
  renderParticipants(data.participants);

  classStartTime = Date.now();
  startTimer();
});

function startTimer() {
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    const secs = Math.floor((Date.now() - classStartTime) / 1000);
    document.getElementById("classTimer").textContent = formatDuration(secs);
  }, 1000);
}

// ---------------- دوربین و پخش زنده (WebRTC) ----------------
async function startCamera() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  } catch (err) {
    showToast("دسترسی به دوربین/میکروفون ممکن نشد: " + err.message);
    return;
  }
  const video = document.getElementById("localVideo");
  video.srcObject = localStream;
  video.classList.remove("hidden");
  document.getElementById("videoPlaceholder").classList.add("hidden");

  document.getElementById("startCamBtn").classList.add("hidden");
  document.getElementById("micBtn").classList.remove("hidden");
  document.getElementById("camBtn").classList.remove("hidden");
  document.getElementById("screenBtn").classList.remove("hidden");
  document.getElementById("stopCamBtn").classList.remove("hidden");

  // برای دانش‌آموزانی که قبل از شروع دوربین منتظر بودند
  pendingViewers.forEach((sid) => createOfferForViewer(sid));
  pendingViewers = [];
}

function stopCamera() {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
    isScreenSharing = false;
  }
  Object.values(peerConnections).forEach((pc) => pc.close());
  peerConnections = {};

  const video = document.getElementById("localVideo");
  video.srcObject = null;
  video.classList.add("hidden");
  document.getElementById("videoPlaceholder").classList.remove("hidden");

  document.getElementById("startCamBtn").classList.remove("hidden");
  document.getElementById("micBtn").classList.add("hidden");
  document.getElementById("camBtn").classList.add("hidden");
  document.getElementById("screenBtn").classList.add("hidden");
  document.getElementById("stopCamBtn").classList.add("hidden");
  showToast("پخش زنده متوقف شد.");
}

function toggleMic() {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  const btn = document.getElementById("micBtn");
  btn.classList.toggle("off", !track.enabled);
  btn.textContent = track.enabled ? "🎤" : "🔇";
}

function toggleCam() {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  const btn = document.getElementById("camBtn");
  btn.classList.toggle("off", !track.enabled);
  btn.textContent = track.enabled ? "📷" : "🚫";
}

async function toggleScreenShare() {
  if (!isScreenSharing) {
    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch (err) {
      return;
    }
    const screenTrack = screenStream.getVideoTracks()[0];
    replaceVideoTrackInAllPeers(screenTrack);
    document.getElementById("localVideo").srcObject = screenStream;
    isScreenSharing = true;
    document.getElementById("screenBtn").textContent = "🛑 توقف اشتراک صفحه";

    screenTrack.onended = () => stopScreenShare();
  } else {
    stopScreenShare();
  }
}

function stopScreenShare() {
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  isScreenSharing = false;
  document.getElementById("screenBtn").textContent = "🖥️ اشتراک صفحه";
  if (localStream) {
    const camTrack = localStream.getVideoTracks()[0];
    replaceVideoTrackInAllPeers(camTrack);
    document.getElementById("localVideo").srcObject = localStream;
  }
}

function replaceVideoTrackInAllPeers(track) {
  Object.values(peerConnections).forEach((pc) => {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
    if (sender) sender.replaceTrack(track);
  });
}

function createPeerConnection(viewerSid) {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  peerConnections[viewerSid] = pc;

  const streamToSend = isScreenSharing ? screenStream : localStream;
  if (streamToSend) {
    streamToSend.getTracks().forEach((track) => pc.addTrack(track, streamToSend));
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit("webrtc_ice", { to_sid: viewerSid, candidate: event.candidate });
    }
  };

  return pc;
}

async function createOfferForViewer(viewerSid) {
  if (!localStream && !screenStream) {
    pendingViewers.push(viewerSid);
    return;
  }
  const pc = createPeerConnection(viewerSid);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit("webrtc_offer", { to_sid: viewerSid, offer });
}

socket.on("new_viewer", (data) => {
  createOfferForViewer(data.sid);
});

socket.on("webrtc_answer", async (data) => {
  const pc = peerConnections[data.from_sid];
  if (pc) {
    await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
  }
});

socket.on("webrtc_ice", async (data) => {
  const pc = peerConnections[data.from_sid];
  if (pc && data.candidate) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (e) {}
  }
});

// ---------------- شرکت‌کنندگان ----------------
function renderParticipants(list) {
  document.getElementById("peopleCountBadge").textContent = `(${list.length})`;
  const wrap = document.getElementById("participantsList");
  if (list.length === 0) {
    wrap.innerHTML = '<div class="empty-state">هنوز دانش‌آموزی وارد نشده است.</div>';
    return;
  }
  wrap.innerHTML = list
    .map(
      (p) => `
      <div class="participant-row">
        <span class="p-name">${p.hand_raised ? '<span class="hand-icon">✋</span>' : "👤"} ${escapeHtml(p.name)}</span>
        <button class="btn btn-sm btn-outline" onclick="kickStudent('${p.sid}')">اخراج</button>
      </div>`
    )
    .join("");
}

socket.on("participants_update", (list) => renderParticipants(list));

socket.on("user_left", (data) => {
  const pc = peerConnections[data.sid];
  if (pc) {
    pc.close();
    delete peerConnections[data.sid];
  }
});

function kickStudent(sid) {
  if (confirm("آیا از اخراج این دانش‌آموز مطمئن هستید؟")) {
    socket.emit("kick_student", { sid });
  }
}

socket.on("hand_raised", (data) => {
  showToast(`✋ ${data.name} درخواست صحبت دارد`);
});

// ---------------- تب‌ها ----------------
function switchTab(tab) {
  document.getElementById("tabChat").classList.toggle("active", tab === "chat");
  document.getElementById("tabPeople").classList.toggle("active", tab === "people");
  document.getElementById("tabChatBtn").classList.toggle("active", tab === "chat");
  document.getElementById("tabPeopleBtn").classList.toggle("active", tab === "people");
}

// ---------------- گفتگو ----------------
function renderMessage(msg) {
  const wrap = document.getElementById("chatMessages");
  const div = document.createElement("div");
  div.className = "msg" + (msg.role === "teacher" ? " teacher-msg" : "");
  div.id = "msg-" + msg.id;
  div.innerHTML = `
    <button class="del-btn" onclick="deleteMessage('${msg.id}')" title="حذف پیام">🗑️</button>
    <div class="msg-head"><span class="name">${escapeHtml(msg.name)}</span><span>${msg.time}</span></div>
    <div class="msg-text">${escapeHtml(msg.text)}</div>`;
  wrap.appendChild(div);
  wrap.scrollTop = wrap.scrollHeight;
}

function sendChatMessage() {
  const input = document.getElementById("chatInput");
  const text = input.value.trim();
  if (!text) return;
  socket.emit("chat_message", { text });
  input.value = "";
}

socket.on("new_message", renderMessage);

socket.on("message_deleted", (data) => {
  const el = document.getElementById("msg-" + data.id);
  if (el) el.remove();
});

socket.on("chat_cleared", () => {
  document.getElementById("chatMessages").innerHTML = "";
});

function deleteMessage(id) {
  socket.emit("delete_message", { message_id: id });
}

function clearChat() {
  if (confirm("همه پیام‌های این کلاس پاک شوند؟")) {
    socket.emit("clear_chat");
  }
}

// ---------------- تنظیمات ----------------
function onToggleChatEnabled() {
  const enabled = document.getElementById("chatEnabledToggle").checked;
  socket.emit("toggle_setting", { key: "chat_enabled", value: enabled });
}

function onToggleLockClass() {
  const locked = document.getElementById("lockClassToggle").checked;
  socket.emit("lock_class", { locked });
  document.getElementById("lockedBadge").classList.toggle("hidden", !locked);
}

function copyClassLink() {
  const link = window.location.origin + "/student/" + CLASS_ID;
  navigator.clipboard
    .writeText(link)
    .then(() => showToast("لینک کلاس کپی شد ✅"))
    .catch(() => showToast(link));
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

// ---------------- پایان کلاس ----------------
function confirmEndClass() {
  if (confirm("با پایان دادن کلاس، تمام اطلاعات (پیام‌ها و اتصال دانش‌آموزان) برای همیشه پاک می‌شود. ادامه می‌دهید؟")) {
    socket.emit("end_class");
  }
}

socket.on("class_ended", () => {
  clearInterval(timerInterval);
  sessionStorage.removeItem("teacher_token_" + CLASS_ID);
  alert("کلاس با موفقیت پایان یافت و اطلاعات آن پاک شد.");
  window.location.href = "/";
});

window.addEventListener("beforeunload", () => {
  // اجازه می‌دهیم سرور به صورت خودکار قطع اتصال را مدیریت کند
});
