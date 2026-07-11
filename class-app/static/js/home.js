const socket = io();
let isPublicSelected = true;

socket.on("connect_error", () => {
  showToast("⚠️ اتصال به سرور برقرار نشد. اتصال اینترنت یا آدرس سایت را بررسی کنید.", 5000);
});

// ---------- مودال ساخت کلاس ----------
function openCreateModal() {
  document.getElementById("createModal").classList.add("open");
}
function closeCreateModal() {
  document.getElementById("createModal").classList.remove("open");
  document.getElementById("createError").classList.remove("show");
}
function selectClassType(isPublic) {
  isPublicSelected = isPublic;
  document.getElementById("pillPublic").classList.toggle("active", isPublic);
  document.getElementById("pillPrivate").classList.toggle("active", !isPublic);
  document.getElementById("passwordGroup").classList.toggle("hidden", isPublic);
}

function submitCreateForm(e) {
  e.preventDefault();
  const teacherName = document.getElementById("teacherName").value.trim();
  const title = document.getElementById("classTitle").value.trim();
  const password = document.getElementById("classPassword").value.trim();

  if (!isPublicSelected && !password) {
    const err = document.getElementById("createError");
    err.textContent = "برای کلاس خصوصی وارد کردن رمز عبور الزامی است.";
    err.classList.add("show");
    return false;
  }

  socket.emit("create_class", {
    teacher_name: teacherName,
    title: title,
    is_public: isPublicSelected,
    password: password,
  });
  return false;
}

socket.on("class_created", (data) => {
  sessionStorage.setItem("teacher_token_" + data.class_id, data.token);
  window.location.href = "/teacher/" + data.class_id;
});

socket.on("create_error", (data) => {
  const err = document.getElementById("createError");
  err.textContent = data.message;
  err.classList.add("show");
});

// ---------- ورود دانش‌آموز ----------
function submitJoinForm(e) {
  e.preventDefault();
  const code = document.getElementById("joinClassCode").value.trim().toUpperCase();
  const name = document.getElementById("joinName").value.trim();
  const password = document.getElementById("joinPassword").value.trim();
  if (!code || !name) return false;
  const params = new URLSearchParams({ name, password });
  window.location.href = "/student/" + code + "?" + params.toString();
  return false;
}

function quickJoinPublic(classId) {
  const name = prompt("نام شما برای ورود به کلاس:");
  if (!name || !name.trim()) return;
  const params = new URLSearchParams({ name: name.trim() });
  window.location.href = "/student/" + classId + "?" + params.toString();
}

// ---------- لیست کلاس‌های عمومی ----------
function refreshPublicClasses() {
  socket.emit("get_public_classes");
}

socket.on("connect", () => {
  refreshPublicClasses();
});

socket.on("public_classes_list", (list) => {
  const grid = document.getElementById("publicGrid");
  if (!list || list.length === 0) {
    grid.innerHTML = '<div class="empty-state">در حال حاضر هیچ کلاس عمومی فعالی وجود ندارد.</div>';
    return;
  }
  grid.innerHTML = list
    .map(
      (c) => `
      <div class="public-item">
        <h4>${escapeHtml(c.title)}</h4>
        <div class="meta">معلم: ${escapeHtml(c.teacher_name)} &middot; <b>${c.count} نفر آنلاین</b></div>
        <button class="btn btn-primary btn-sm btn-block" ${c.locked ? "disabled" : ""} onclick="quickJoinPublic('${c.class_id}')">
          ${c.locked ? "🔒 ورود قفل است" : "ورود سریع"}
        </button>
      </div>`
    )
    .join("");
});

setInterval(refreshPublicClasses, 6000);
