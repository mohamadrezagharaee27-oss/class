# -*- coding: utf-8 -*-
"""
Class - پلتفرم کلاس آنلاین زنده
Flask + Flask-SocketIO backend
همه‌ی داده‌ها در حافظه (in-memory) نگه‌داری می‌شوند و نیازی به دیتابیس یا لاگین نیست.
به محض پایان دادن کلاس توسط معلم، تمام اطلاعات آن کلاس (پیام‌ها، شرکت‌کنندگان و ...) پاک می‌شود.
"""

import os
import time
import uuid
import string
import random

from flask import Flask, render_template, request
from flask_socketio import SocketIO, join_room, leave_room, emit

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "class-app-dev-secret")

socketio = SocketIO(
    app,
    cors_allowed_origins="*",
    async_mode="threading",
    ping_timeout=25,
    ping_interval=10,
)

# ---------------------------------------------------------------------------
# حافظه‌ی موقت برنامه (In-memory storage)
# ---------------------------------------------------------------------------
# classes[class_id] = {
#     'title': str,
#     'teacher_name': str,
#     'teacher_sid': str|None,
#     'teacher_token': str,
#     'is_public': bool,
#     'password': str|None,
#     'locked': bool,
#     'students': {sid: {'name': str, 'hand_raised': bool}},
#     'messages': [{'id','sid','name','text','time','role'}],
#     'settings': {'chat_enabled': bool},
#     'created_at': float,
# }
classes = {}

# sid_map[sid] = {'class_id': str, 'role': 'teacher'|'student', 'name': str}
sid_map = {}

CLASS_ID_CHARS = string.ascii_uppercase + string.digits
CLASS_ID_CONFUSING = "0O1I"
CLASS_ID_SAFE_CHARS = "".join(c for c in CLASS_ID_CHARS if c not in CLASS_ID_CONFUSING)


def generate_class_id(length=6):
    while True:
        cid = "".join(random.choice(CLASS_ID_SAFE_CHARS) for _ in range(length))
        if cid not in classes:
            return cid


def public_class_summary(cid, c):
    return {
        "class_id": cid,
        "title": c["title"],
        "teacher_name": c["teacher_name"],
        "count": len(c["students"]),
        "locked": c["locked"],
    }


def broadcast_participants(class_id):
    c = classes.get(class_id)
    if not c:
        return
    participants = [
        {"sid": sid, "name": s["name"], "hand_raised": s["hand_raised"]}
        for sid, s in c["students"].items()
    ]
    socketio.emit("participants_update", participants, room=class_id)


def broadcast_public_list():
    result = [public_class_summary(cid, c) for cid, c in classes.items() if c["is_public"]]
    socketio.emit("public_classes_list", result)


def close_class(class_id, reason="teacher_ended"):
    c = classes.get(class_id)
    if not c:
        return
    socketio.emit("class_ended", {"reason": reason}, room=class_id)
    for sid in list(c["students"].keys()):
        sid_map.pop(sid, None)
    if c.get("teacher_sid"):
        sid_map.pop(c["teacher_sid"], None)
    classes.pop(class_id, None)
    broadcast_public_list()


# ---------------------------------------------------------------------------
# مسیرهای صفحات (Routes)
# ---------------------------------------------------------------------------
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/teacher/<class_id>")
def teacher_page(class_id):
    return render_template("teacher.html", class_id=class_id.upper())


@app.route("/student/<class_id>")
def student_page(class_id):
    return render_template("student.html", class_id=class_id.upper())


@app.route("/healthz")
def healthz():
    return {"status": "ok", "active_classes": len(classes)}


# ---------------------------------------------------------------------------
# رویدادهای Socket.IO
# ---------------------------------------------------------------------------
@socketio.on("connect")
def on_connect():
    pass


@socketio.on("disconnect")
def on_disconnect():
    info = sid_map.pop(request.sid, None)
    if not info:
        return
    class_id = info["class_id"]
    c = classes.get(class_id)
    if not c:
        return
    if info["role"] == "teacher":
        # وقتی معلم قطع ارتباط بدهد، کلاس بسته و همه اطلاعات پاک می‌شود
        close_class(class_id, reason="teacher_disconnected")
    else:
        if request.sid in c["students"]:
            del c["students"][request.sid]
        socketio.emit("user_left", {"sid": request.sid}, room=class_id)
        broadcast_participants(class_id)
        broadcast_public_list()


# --- ساخت کلاس ---------------------------------------------------------
@socketio.on("create_class")
def handle_create_class(data):
    data = data or {}
    title = (data.get("title") or "کلاس بدون نام").strip()[:50] or "کلاس بدون نام"
    teacher_name = (data.get("teacher_name") or "معلم").strip()[:30] or "معلم"
    is_public = bool(data.get("is_public", True))
    password = (data.get("password") or "").strip() if not is_public else None

    if not is_public and not password:
        emit("create_error", {"message": "برای ساخت کلاس خصوصی وارد کردن رمز عبور الزامی است."})
        return

    class_id = generate_class_id()
    token = uuid.uuid4().hex

    classes[class_id] = {
        "title": title,
        "teacher_name": teacher_name,
        "teacher_sid": None,
        "teacher_token": token,
        "is_public": is_public,
        "password": password,
        "locked": False,
        "students": {},
        "messages": [],
        "settings": {"chat_enabled": True},
        "created_at": time.time(),
    }

    emit("class_created", {"class_id": class_id, "token": token})
    broadcast_public_list()


# --- بازیابی نشست معلم بعد از رفرش صفحه --------------------------------
@socketio.on("restore_teacher")
def handle_restore_teacher(data):
    data = data or {}
    class_id = (data.get("class_id") or "").strip().upper()
    token = data.get("token")
    c = classes.get(class_id)
    if not c or c["teacher_token"] != token:
        emit("teacher_restore_error", {"message": "کلاس یافت نشد یا دسترسی معلم معتبر نیست."})
        return

    c["teacher_sid"] = request.sid
    sid_map[request.sid] = {"class_id": class_id, "role": "teacher", "name": c["teacher_name"]}
    join_room(class_id)

    emit(
        "teacher_restored",
        {
            "title": c["title"],
            "teacher_name": c["teacher_name"],
            "is_public": c["is_public"],
            "locked": c["locked"],
            "settings": c["settings"],
            "messages": c["messages"],
            "participants": [
                {"sid": sid, "name": s["name"], "hand_raised": s["hand_raised"]}
                for sid, s in c["students"].items()
            ],
        },
    )
    # به معلم بگو که برای همه دانش‌آموزان فعلی نیز باید تصویر بفرستد
    for sid in c["students"].keys():
        emit("new_viewer", {"sid": sid})


# --- لیست کلاس‌های عمومی -------------------------------------------------
@socketio.on("get_public_classes")
def handle_get_public_classes():
    result = [public_class_summary(cid, c) for cid, c in classes.items() if c["is_public"]]
    emit("public_classes_list", result)


# --- ورود دانش‌آموز به کلاس ----------------------------------------------
@socketio.on("join_class")
def handle_join_class(data):
    data = data or {}
    class_id = (data.get("class_id") or "").strip().upper()
    name = (data.get("name") or "دانش‌آموز").strip()[:30] or "دانش‌آموز"
    password = data.get("password") or ""

    c = classes.get(class_id)
    if not c:
        emit("join_error", {"message": "کلاسی با این کد پیدا نشد. کد را بررسی کنید."})
        return
    if c["locked"]:
        emit("join_error", {"message": "ورود به این کلاس توسط معلم قفل شده است."})
        return
    if not c["is_public"] and c["password"] != password:
        emit("join_error", {"message": "رمز عبور کلاس اشتباه است."})
        return

    sid = request.sid
    c["students"][sid] = {"name": name, "hand_raised": False}
    sid_map[sid] = {"class_id": class_id, "role": "student", "name": name}
    join_room(class_id)

    emit(
        "joined_class",
        {
            "class_id": class_id,
            "title": c["title"],
            "teacher_name": c["teacher_name"],
            "teacher_sid": c["teacher_sid"],
            "settings": c["settings"],
            "messages": c["messages"],
        },
    )
    socketio.emit("user_joined", {"sid": sid, "name": name}, room=class_id, include_self=False)
    broadcast_participants(class_id)
    broadcast_public_list()

    if c["teacher_sid"]:
        socketio.emit("new_viewer", {"sid": sid}, room=c["teacher_sid"])


@socketio.on("leave_class")
def handle_leave_class():
    info = sid_map.pop(request.sid, None)
    if not info or info["role"] != "student":
        return
    class_id = info["class_id"]
    c = classes.get(class_id)
    if c and request.sid in c["students"]:
        del c["students"][request.sid]
        leave_room(class_id)
        socketio.emit("user_left", {"sid": request.sid}, room=class_id)
        broadcast_participants(class_id)
        broadcast_public_list()


# --- سیگنالینگ WebRTC (رله‌ی پیام بین معلم و دانش‌آموز) -------------------
@socketio.on("webrtc_offer")
def handle_webrtc_offer(data):
    to_sid = data.get("to_sid")
    offer = data.get("offer")
    if to_sid:
        emit("webrtc_offer", {"from_sid": request.sid, "offer": offer}, room=to_sid)


@socketio.on("webrtc_answer")
def handle_webrtc_answer(data):
    to_sid = data.get("to_sid")
    answer = data.get("answer")
    if to_sid:
        emit("webrtc_answer", {"from_sid": request.sid, "answer": answer}, room=to_sid)


@socketio.on("webrtc_ice")
def handle_webrtc_ice(data):
    to_sid = data.get("to_sid")
    candidate = data.get("candidate")
    if to_sid:
        emit("webrtc_ice", {"from_sid": request.sid, "candidate": candidate}, room=to_sid)


# --- گفتگوی زنده (Chat) --------------------------------------------------
@socketio.on("chat_message")
def handle_chat_message(data):
    info = sid_map.get(request.sid)
    if not info:
        return
    class_id = info["class_id"]
    c = classes.get(class_id)
    if not c:
        return
    if info["role"] == "student" and not c["settings"].get("chat_enabled", True):
        emit("chat_error", {"message": "ارسال پیام توسط معلم موقتاً غیرفعال شده است."})
        return

    text = (data.get("text") or "").strip()[:500]
    if not text:
        return

    msg = {
        "id": uuid.uuid4().hex[:10],
        "sid": request.sid,
        "name": info["name"],
        "text": text,
        "time": time.strftime("%H:%M"),
        "role": info["role"],
    }
    c["messages"].append(msg)
    if len(c["messages"]) > 300:
        c["messages"] = c["messages"][-300:]
    socketio.emit("new_message", msg, room=class_id)


@socketio.on("delete_message")
def handle_delete_message(data):
    info = sid_map.get(request.sid)
    if not info or info["role"] != "teacher":
        return
    c = classes.get(info["class_id"])
    if not c:
        return
    mid = data.get("message_id")
    c["messages"] = [m for m in c["messages"] if m["id"] != mid]
    socketio.emit("message_deleted", {"id": mid}, room=info["class_id"])


@socketio.on("clear_chat")
def handle_clear_chat():
    info = sid_map.get(request.sid)
    if not info or info["role"] != "teacher":
        return
    c = classes.get(info["class_id"])
    if not c:
        return
    c["messages"] = []
    socketio.emit("chat_cleared", {}, room=info["class_id"])


# --- کنترل‌های معلم روی کلاس ----------------------------------------------
@socketio.on("toggle_setting")
def handle_toggle_setting(data):
    info = sid_map.get(request.sid)
    if not info or info["role"] != "teacher":
        return
    c = classes.get(info["class_id"])
    if not c:
        return
    key = data.get("key")
    value = bool(data.get("value"))
    if key in c["settings"]:
        c["settings"][key] = value
        socketio.emit("setting_changed", {"key": key, "value": value}, room=info["class_id"])


@socketio.on("lock_class")
def handle_lock_class(data):
    info = sid_map.get(request.sid)
    if not info or info["role"] != "teacher":
        return
    c = classes.get(info["class_id"])
    if not c:
        return
    c["locked"] = bool(data.get("locked"))
    socketio.emit("class_locked", {"locked": c["locked"]}, room=info["class_id"])
    broadcast_public_list()


@socketio.on("kick_student")
def handle_kick_student(data):
    info = sid_map.get(request.sid)
    if not info or info["role"] != "teacher":
        return
    class_id = info["class_id"]
    c = classes.get(class_id)
    if not c:
        return
    target = data.get("sid")
    if target in c["students"]:
        del c["students"][target]
        socketio.emit("kicked", {}, room=target)
        leave_room(class_id, sid=target)
        sid_map.pop(target, None)
        broadcast_participants(class_id)
        broadcast_public_list()


@socketio.on("raise_hand")
def handle_raise_hand():
    info = sid_map.get(request.sid)
    if not info or info["role"] != "student":
        return
    c = classes.get(info["class_id"])
    if not c or request.sid not in c["students"]:
        return
    c["students"][request.sid]["hand_raised"] = True
    broadcast_participants(info["class_id"])
    if c["teacher_sid"]:
        socketio.emit(
            "hand_raised", {"sid": request.sid, "name": info["name"]}, room=c["teacher_sid"]
        )


@socketio.on("lower_hand")
def handle_lower_hand(data=None):
    info = sid_map.get(request.sid)
    if not info:
        return
    c = classes.get(info["class_id"])
    if not c:
        return
    target_sid = (data or {}).get("sid") if info["role"] == "teacher" else request.sid
    if target_sid in c["students"]:
        c["students"][target_sid]["hand_raised"] = False
        broadcast_participants(info["class_id"])


@socketio.on("send_reaction")
def handle_send_reaction(data):
    info = sid_map.get(request.sid)
    if not info:
        return
    emoji = (data.get("emoji") or "👍")[:8]
    socketio.emit(
        "reaction", {"emoji": emoji, "name": info["name"]}, room=info["class_id"], include_self=True
    )


@socketio.on("end_class")
def handle_end_class():
    info = sid_map.get(request.sid)
    if not info or info["role"] != "teacher":
        return
    close_class(info["class_id"], reason="teacher_ended")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    socketio.run(app, host="0.0.0.0", port=port, debug=True)
