import hashlib
import hmac
import os
import secrets
import time
from collections import defaultdict, deque
from datetime import timedelta
from functools import wraps
from threading import Lock

from flask import Flask, redirect, render_template_string, request, session, url_for, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
TEMPLATE_DIR = os.path.join(BASE_DIR, "templates")

app = Flask(__name__, static_folder=STATIC_DIR, static_url_path="/static")
app.secret_key = os.environ.get("SECRET_KEY") or os.urandom(32)
# Render terminates HTTPS at one trusted reverse proxy. For another host, adjust proxy counts.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "true").lower() == "true",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=1 * 1024 * 1024,  # no file uploads; only tiny login form posts
)
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
AUTH_VERSION = hashlib.sha256(APP_PASSWORD.encode("utf-8")).hexdigest()
APP_TITLE = os.environ.get("APP_TITLE", "Tally Data Extraction Studio")

# Simple in-memory login throttling. For a multi-instance deployment, configure the
# hosting provider's edge rate limit as well.
_attempts = defaultdict(deque)
_attempt_lock = Lock()

LOGIN_HTML = r'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Tally Data Extraction Studio</title><link rel="stylesheet" href="{{ url_for('static', filename='style.css') }}"></head>
<body class="auth-body"><main class="auth-shell"><div class="auth-brand"><div class="brand-mark">T</div><div><div class="brand-name">Tally Data Extraction Studio</div><div class="brand-sub">PRIVATE WORKSPACE</div></div></div>
<section class="auth-card"><div class="eyebrow">SECURE ACCESS</div><h1>Welcome back.</h1><p class="muted">Enter the access password provided by your workspace administrator.</p>
{% if error %}<div class="auth-error" role="alert">{{ error }}</div>{% endif %}
<form method="post" action="{{ url_for('login') }}"><input type="hidden" name="csrf_token" value="{{ csrf_token }}"><label for="password">Access password</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus placeholder="Enter password"><button class="btn btn-primary auth-submit" type="submit">Open workspace <span aria-hidden="true">→</span></button></form>
<div class="privacy-note"><span class="privacy-dot"></span><span>Your Tally files are processed in this browser. The application does not send selected files to this server.</span></div></section>
<div class="auth-foot">READ-ONLY EXTRACTION · LOCAL FILE PROCESSING</div></main></body></html>'''


def login_required(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        if not session.get("authenticated") or session.get("auth_version") != AUTH_VERSION:
            session.clear()
            return redirect(url_for("login", next=request.path))
        return fn(*args, **kwargs)
    return wrapped


def security_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.is_secure:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), local-network=(self), loopback-network=(self)"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; connect-src 'self' http://127.0.0.1:8765; object-src 'none'; base-uri 'self'; "
        "frame-ancestors 'none'; form-action 'self'"
    )
    if request.endpoint not in ("healthz",):
        response.headers["Cache-Control"] = "no-store"
    return response


app.after_request(security_headers)


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": "tally-data-extraction-studio"}


@app.route("/", methods=["GET", "POST"])
@app.route("/login", methods=["GET", "POST"])
def login():
    if not APP_PASSWORD:
        return ("Server setup incomplete: set APP_PASSWORD in the hosting environment.", 503)
    if session.get("authenticated") and session.get("auth_version") == AUTH_VERSION and request.method == "GET":
        return redirect(url_for("workspace"))
    error = None
    if request.method == "POST":
        expected_csrf = session.pop("login_csrf", "")
        supplied_csrf = request.form.get("csrf_token", "")
        if not expected_csrf or not hmac.compare_digest(expected_csrf, supplied_csrf):
            error = "Your sign-in form expired. Refresh the page and try again."
        ip = request.remote_addr or "unknown"
        now = time.time()
        with _attempt_lock:
            bucket = _attempts[ip]
            while bucket and now - bucket[0] > 900:
                bucket.popleft()
            blocked = len(bucket) >= 8
            if not blocked and error is None:
                bucket.append(now)
        if error is not None:
            pass
        elif blocked:
            error = "Too many attempts. Please try again in 15 minutes."
        elif hmac.compare_digest(request.form.get("password", ""), APP_PASSWORD):
            session.clear()
            session.permanent = True
            session["authenticated"] = True
            session["auth_version"] = AUTH_VERSION
            session["signed_in_at"] = int(now)
            with _attempt_lock:
                _attempts.pop(ip, None)
            target = request.args.get("next", "")
            if target != url_for("workspace"):
                target = url_for("workspace")
            return redirect(target)
        else:
            error = "That password was not recognised. Check it and try again."
    csrf_token = secrets.token_urlsafe(32)
    session["login_csrf"] = csrf_token
    return render_template_string(LOGIN_HTML, error=error, csrf_token=csrf_token)


@app.get("/app")
@login_required
def workspace():
    return send_from_directory(TEMPLATE_DIR, "app.html")


@app.post("/logout")
@login_required
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.get("/manifest.webmanifest")
def manifest():
    return send_from_directory(STATIC_DIR, "manifest.webmanifest", mimetype="application/manifest+json")


if __name__ == "__main__":
    if not APP_PASSWORD:
        raise SystemExit("Set APP_PASSWORD before starting the app. See .env.example and README.md.")
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), debug=False)
