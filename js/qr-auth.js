/* ============================================================
   qr-auth.js — the QR "scan your physical ID card" step that runs
   AFTER name + school ID already passed, on auth.html.

   Depends on:
     - pb / pb.authStore          (js/pocketbase-config.js)
     - jsQR                       (CDN, loaded on auth.html)
   Used by:
     - js/auth.js, right before it would otherwise redirect to
       student.html / staff.html.

   Nothing here blocks a login from a second device — per how this
   school wants it, a mismatched device_id just gets logged
   server-side (see /api/custom/verify-qr in pb_hooks/main.pb.js)
   for admins/staff to review, it never stops the sign-in.
   ============================================================ */

/** A random id this BROWSER generates for itself once, and reuses
 * from then on. Not tied to the person — it's "has this device
 * been seen signing in as this account before", not a fingerprint
 * of the hardware itself. */
function getDeviceId() {
  const KEY = "chuvera_device_id";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    localStorage.setItem(KEY, id);
  }
  return id;
}

/** Calls the server-side check. Throws with a human-readable
 * message on any failure (wrong code, network, etc.) */
async function verifyQrSecret(secret) {
  let result;
  try {
    result = await pb.send("/api/custom/verify-qr", {
      method: "POST",
      body: { secret, deviceId: getDeviceId() },
    });
  } catch (err) {
    throw new Error(err?.response?.error || err?.data?.error || err?.message || "Couldn't verify that QR code.");
  }
  if (result?.error) throw new Error(result.error);
  return result;
}

let QR_STYLE_INJECTED = false;
function injectQrScanStyles() {
  if (QR_STYLE_INJECTED) return;
  QR_STYLE_INJECTED = true;
  const style = document.createElement("style");
  style.textContent = `
    .qr-scan-backdrop { position: fixed; inset: 0; background: rgba(14,31,25,0.72); backdrop-filter: blur(3px); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 20px; font-family: 'Inter', sans-serif; }
    .qr-scan-card { background: #fff; border-radius: 22px; width: 100%; max-width: 380px; padding: 22px; box-shadow: 0 30px 60px rgba(0,0,0,0.35); }
    .qr-scan-title { font-family: 'Sora', sans-serif; font-weight: 800; font-size: 18px; color: #0e1f19; margin-bottom: 4px; }
    .qr-scan-sub { font-size: 13px; color: #52524a; margin-bottom: 14px; line-height: 1.4; }
    .qr-scan-viewport { position: relative; width: 100%; aspect-ratio: 1 / 1; border-radius: 16px; overflow: hidden; background: #0e1f19; }
    .qr-scan-viewport video { width: 100%; height: 100%; object-fit: cover; }
    .qr-scan-frame { position: absolute; inset: 12%; border: 3px solid rgba(255,255,255,0.85); border-radius: 14px; box-shadow: 0 0 0 999px rgba(0,0,0,0.25); pointer-events: none; }
    .qr-scan-status { min-height: 20px; font-size: 13px; margin-top: 12px; text-align: center; color: #2b5646; font-weight: 600; }
    .qr-scan-status.is-error { color: #b42318; }
    .qr-scan-actions { display: flex; gap: 10px; margin-top: 14px; }
    .qr-scan-actions button { flex: 1; font-family: 'Inter', sans-serif; font-weight: 600; font-size: 14px; padding: 11px; border-radius: 12px; border: none; cursor: pointer; }
    .qr-scan-cancel { background: #f1f1ec; color: #0e1f19; }
    .qr-scan-retry { background: #2b5646; color: #fff; display: none; }
  `;
  document.head.appendChild(style);
}

/** Opens the camera + QR-scan modal. `expectedRecordId` is the
 * just-signed-in record's id (so a scan of a DIFFERENT person's
 * card gets rejected client-side before it ever hits the server).
 * Calls onSuccess() once verify-qr returns success, or onCancel()
 * if the person backs out. */
function openQrScanModal({ expectedRecordId, onSuccess, onCancel }) {
  injectQrScanStyles();

  const backdrop = document.createElement("div");
  backdrop.className = "qr-scan-backdrop";
  backdrop.innerHTML = `
    <div class="qr-scan-card">
      <p class="qr-scan-title">Scan your ID card</p>
      <p class="qr-scan-sub">Flip your ID card over and hold the QR code on the back up to the camera.</p>
      <div class="qr-scan-viewport">
        <video autoplay playsinline muted></video>
        <div class="qr-scan-frame"></div>
      </div>
      <p class="qr-scan-status"></p>
      <div class="qr-scan-actions">
        <button type="button" class="qr-scan-cancel">Cancel</button>
        <button type="button" class="qr-scan-retry">Try again</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const videoEl = backdrop.querySelector("video");
  const statusEl = backdrop.querySelector(".qr-scan-status");
  const cancelBtn = backdrop.querySelector(".qr-scan-cancel");
  const retryBtn = backdrop.querySelector(".qr-scan-retry");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  let stream = null;
  let rafId = null;
  let stopped = false;
  let verifying = false;

  function setStatus(msg, isError) {
    statusEl.textContent = msg || "";
    statusEl.classList.toggle("is-error", !!isError);
  }

  function cleanup() {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    backdrop.remove();
  }

  cancelBtn.addEventListener("click", () => {
    cleanup();
    onCancel && onCancel();
  });

  retryBtn.addEventListener("click", () => {
    retryBtn.style.display = "none";
    setStatus("");
    startCamera();
  });

  function tick() {
    if (stopped || verifying) return;
    if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA) {
      canvas.width = videoEl.videoWidth;
      canvas.height = videoEl.videoHeight;
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = typeof jsQR === "function" ? jsQR(frame.data, frame.width, frame.height) : null;
      if (code && code.data) {
        handleDecoded(code.data);
        return; // handleDecoded restarts the loop itself if needed
      }
    }
    rafId = requestAnimationFrame(tick);
  }

  async function handleDecoded(text) {
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      setStatus("That code isn't a Chuvera ID card. Keep trying.", true);
      rafId = requestAnimationFrame(tick);
      return;
    }
    if (!payload || payload.id !== expectedRecordId || !payload.secret) {
      setStatus("That's a different ID card — scan your own.", true);
      rafId = requestAnimationFrame(tick);
      return;
    }

    verifying = true;
    setStatus("Verifying...", false);
    try {
      await verifyQrSecret(payload.secret);
      cleanup();
      onSuccess && onSuccess();
    } catch (err) {
      setStatus(err.message || "Couldn't verify that code. Try again.", true);
      verifying = false;
      setTimeout(() => {
        if (!stopped) rafId = requestAnimationFrame(tick);
      }, 1200);
    }
  }

  async function startCamera() {
    setStatus("Starting camera...", false);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).catch(() => navigator.mediaDevices.getUserMedia({ video: true }));
      videoEl.srcObject = stream;
      setStatus("", false);
      rafId = requestAnimationFrame(tick);
    } catch (err) {
      setStatus("Camera access is blocked. Allow camera permission for this site, then try again.", true);
      retryBtn.style.display = "block";
    }
  }

  startCamera();
}
