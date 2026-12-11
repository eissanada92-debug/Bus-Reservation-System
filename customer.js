"use strict";

const csrfToken = { value: "" };
let sessionUser = null;
let trips = [];
let bookingsEnabled = false;
let paymentConfig = { methods: {}, destinations: {} };
let authMode = "login";

const byId = id => document.getElementById(id);
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
const money = value => `${Number(value || 0).toLocaleString("ar-EG", { maximumFractionDigits: 2 })} ج.م`;
const displayDate = value => new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium" })
  .format(new Date(`${value}T12:00:00`));

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["Content-Type"] = "application/json";
  if (csrfToken.value && options.method && options.method !== "GET") {
    headers["X-CSRF-Token"] = csrfToken.value;
  }
  const response = await fetch(path, { credentials: "same-origin", ...options, headers });
  const data = response.headers.get("content-type")?.includes("application/json")
    ? await response.json() : {};
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function showToast(message, isError = false) {
  const toast = document.createElement("div");
  toast.className = `toast${isError ? " error" : ""}`;
  toast.textContent = message;
  byId("toast-region").append(toast);
  setTimeout(() => toast.remove(), 4000);
}

function setAuthMode(mode) {
  authMode = mode;
  byId("account-title").textContent = mode === "login" ? "تسجيل الدخول" : "إنشاء حساب راكب";
  byId("account-submit").textContent = mode === "login" ? "دخول" : "إنشاء الحساب";
  document.querySelectorAll("[data-auth-mode]").forEach(button => {
    button.classList.toggle("active", button.dataset.authMode === mode);
  });
  document.querySelectorAll(".register-field").forEach(field => {
    field.classList.toggle("hidden", mode !== "register");
    const input = field.querySelector("input");
    if (input) input.required = mode === "register";
  });
  const password = byId("account-form").elements.password;
  password.autocomplete = mode === "login" ? "current-password" : "new-password";
  byId("account-error").textContent = "";
}

function updateAccountUI() {
  byId("account-name").textContent = sessionUser ? `أهلاً ${sessionUser.display_name}` : "";
  byId("account-open").classList.toggle("hidden", Boolean(sessionUser));
  byId("logout-button").classList.toggle("hidden", !sessionUser);
  byId("my-list").innerHTML = sessionUser
    ? `<p class="notice">جاري تحميل حساباتك…</p>`
    : `<p class="notice">سجّل الدخول لعرض حجوزاتك واشتراكاتك.</p>`;
  if (sessionUser) loadMyRecords();
}

function renderStops(routeTrips, alexandriaStops) {
  const routeCards = routeTrips.map(trip => {
    const stopRows = (trip.stops || []).map((stop, index) =>
      `<li><span><b>${escapeHtml(stop.name)}</b><small>${trip.stopsAreSample ? "مثال افتراضي، وليس موقفًا فعليًا" : "موقف مسجل لدى الإدارة"}</small></span><time>${escapeHtml(stop.time)}</time></li>`
    ).join("");
    const emptyMessage = `<p class="route-stops-empty">لم تُسجل مواقف لهذا الخط بعد.</p>`;
    return `<article class="route-stop-card"><header><b>${escapeHtml(trip.source)} ← ${escapeHtml(trip.destination)}</b><small>${escapeHtml(trip.id)} · موعد الرحلة ${escapeHtml(trip.time)}</small></header>${stopRows ? `<ol>${stopRows}</ol>` : emptyMessage}</article>`;
  }).join("");
  const alexandriaRows = alexandriaStops.map(stop =>
    `<li><span><b>${escapeHtml(stop.name)}</b><small>ذكرها صاحب المشروع؛ لم يتم التحقق منها</small></span><time>${escapeHtml(stop.time)}</time></li>`
  ).join("");
  byId("stop-grid").innerHTML = `${routeCards}<article class="route-stop-card owner-stop-card"><header><b>معلومات الإسكندرية المذكورة سابقًا</b><small>مصدرها المستخدم، وليست جدولًا معتمدًا</small></header><ol>${alexandriaRows}</ol></article>`;
}

function renderTrips() {
  const availableTrips = trips.filter(trip => new Date(`${trip.date}T${trip.time}`) > new Date());
  byId("trip-grid").innerHTML = `${bookingsEnabled ? "" : `<p class="notice availability-notice">الحجز والاشتراكات مغلقان مؤقتًا حتى يعتمد الأدمن الأسعار والمواعيد.</p>`}${availableTrips.length ? availableTrips.map(trip => `
    <article class="trip-card">
      <div class="trip-route">${escapeHtml(trip.source)} <span aria-hidden="true">←</span> ${escapeHtml(trip.destination)}</div>
      <p class="trip-meta">${escapeHtml(displayDate(trip.date))} · ${escapeHtml(trip.time)} · ${escapeHtml(trip.id)}</p>
      <p class="seat-count">${trip.seatsAvailable} مقعد متاح من ${trip.seats}</p>
      <div class="trip-prices"><span>الرحلة الواحدة</span><strong>${money(trip.price)}</strong><span>شهري: ${money(trip.monthlyPrice)}</span><span>سنوي: ${money(trip.yearlyPrice)}</span></div>
      <div class="trip-card-actions"><button class="button primary" data-book-trip="${escapeHtml(trip.id)}" ${bookingsEnabled && trip.seatsAvailable ? "" : "disabled"}>احجز رحلة</button><button class="button secondary" data-subscribe-trip="${escapeHtml(trip.id)}" ${bookingsEnabled ? "" : "disabled"}>اشتراك</button></div>
    </article>`).join("") : `<p class="notice">لا توجد رحلات قادمة حاليًا.</p>`}`;
}

function fillPaymentMethods(select, allowCash) {
  const methods = Object.entries(paymentConfig.methods || {})
    .filter(([key, config]) => config.enabled && (allowCash || key !== "cash"));
  select.innerHTML = methods.map(([key, config]) =>
    `<option value="${escapeHtml(key)}">${escapeHtml(config.label)}</option>`).join("");
}

function paymentInstructions(method, targetId) {
  const host = byId(targetId);
  const destination = paymentConfig.destinations?.[method];
  if (method === "cash") {
    host.innerHTML = "الدفع نقدًا للمشرف عند الركوب. لا تحتاج لرفع إيصال.";
    return;
  }
  if (!destination) {
    host.textContent = "بيانات التحويل غير متاحة حاليًا. اختر طريقة دفع أخرى.";
    return;
  }
  host.innerHTML = `<strong>حوّل إلى ${escapeHtml(destination.recipient)}</strong><br>بعد التحويل ارفع صورة الإيصال. سيظل الحجز قيد المراجعة إلى أن يتأكد الأدمن من وصول المبلغ. لا ترسل بيانات البطاقة أو الرقم السري.`;
}

function currentTrip(tripId) {
  return trips.find(trip => trip.id === tripId);
}

function openBooking(tripId) {
  if (!sessionUser) {
    byId("account-dialog").showModal();
    showToast("سجّل الدخول أو أنشئ حسابًا قبل الحجز.");
    return;
  }
  const trip = currentTrip(tripId);
  if (!trip) return;
  const form = byId("booking-form");
  form.elements.tripId.value = trip.id;
  const seats = Array.from({ length: Number(trip.seats) }, (_, index) => index + 1)
    .filter(seat => !trip.bookedSeats.includes(seat));
  form.elements.seat.innerHTML = seats.map(seat => `<option value="${seat}">مقعد ${seat}</option>`).join("");
  form.elements.seat.disabled = seats.length === 0;
  fillPaymentMethods(form.elements.paymentMethod, true);
  const paymentMethod = form.elements.paymentMethod.value;
  updateBookingPayment();
  byId("booking-error").textContent = "";
  byId("booking-payment-hint").textContent = `سعر الرحلة: ${money(trip.price)} · رحلة ${escapeHtml(trip.source)} إلى ${escapeHtml(trip.destination)}`;
  if (!seats.length) byId("booking-error").textContent = "اكتملت المقاعد. اختار رحلة أخرى.";
  byId("booking-dialog").showModal();
}

function updateBookingPayment() {
  const method = byId("booking-form").elements.paymentMethod.value;
  paymentInstructions(method, "booking-payment-info");
  byId("booking-form").querySelector(".receipt-field").classList.toggle("hidden", method === "cash");
  byId("booking-form").elements.receipt.required = method !== "cash";
}

function updateSubscriptionPrice() {
  const form = byId("subscription-form");
  const trip = currentTrip(form.elements.tripId.value);
  if (!trip) return;
  byId("subscription-price").textContent = `قيمة الاشتراك: ${money(form.elements.plan.value === "yearly" ? trip.yearlyPrice : trip.monthlyPrice)}`;
  paymentInstructions(form.elements.paymentMethod.value, "subscription-payment-info");
}

function openSubscription(tripId) {
  if (!sessionUser) {
    byId("account-dialog").showModal();
    showToast("سجّل الدخول أو أنشئ حسابًا قبل الاشتراك.");
    return;
  }
  const form = byId("subscription-form");
  form.elements.tripId.value = tripId;
  form.elements.startDate.value = new Date().toLocaleDateString("en-CA");
  fillPaymentMethods(form.elements.paymentMethod, false);
  updateSubscriptionPrice();
  byId("subscription-error").textContent = "";
  byId("subscription-dialog").showModal();
}

function fileAsBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("اختر صورة إيصال التحويل."));
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 4 * 1024 * 1024) {
      reject(new Error("ارفع صورة JPG أو PNG أو WebP حجمها 4MB أو أقل."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("لم نتمكن من قراءة صورة الإيصال."));
    reader.onload = () => resolve({
      receiptData: String(reader.result).split(",", 2)[1],
      receiptMime: file.type
    });
    reader.readAsDataURL(file);
  });
}

async function submitAccount(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const payload = {
    username: String(data.get("username")).trim(),
    password: String(data.get("password"))
  };
  if (authMode === "register") {
    payload.displayName = String(data.get("displayName")).trim();
    payload.phone = String(data.get("phone")).trim();
  }
  byId("account-error").textContent = "";
  try {
    const result = await request(authMode === "login" ? "/api/login" : "/api/register", {
      method: "POST", body: JSON.stringify(payload)
    });
    csrfToken.value = result.csrfToken;
    sessionUser = result.user;
    byId("account-dialog").close();
    form.reset();
    updateAccountUI();
  } catch (error) {
    byId("account-error").textContent = error.message;
  }
}

async function submitBooking(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const method = form.elements.paymentMethod.value;
  byId("booking-error").textContent = "";
  try {
    const proof = method === "cash" ? {} : await fileAsBase64(form.elements.receipt.files[0]);
    const result = await request("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        tripId: form.elements.tripId.value,
        seat: form.elements.seat.value,
        paymentMethod: method,
        ...proof
      })
    });
    byId("booking-dialog").close();
    form.reset();
    showToast(result.message);
    await Promise.all([loadTrips(), loadMyRecords()]);
  } catch (error) {
    byId("booking-error").textContent = error.message;
  }
}

async function submitSubscription(event) {
  event.preventDefault();
  const form = event.currentTarget;
  byId("subscription-error").textContent = "";
  try {
    const proof = await fileAsBase64(form.elements.receipt.files[0]);
    const result = await request("/api/subscriptions", {
      method: "POST",
      body: JSON.stringify({
        tripId: form.elements.tripId.value,
        plan: form.elements.plan.value,
        paymentMethod: form.elements.paymentMethod.value,
        startDate: form.elements.startDate.value,
        ...proof
      })
    });
    byId("subscription-dialog").close();
    form.reset();
    showToast(result.message);
    await loadMyRecords();
  } catch (error) {
    byId("subscription-error").textContent = error.message;
  }
}

function tripDescription(tripId) {
  const trip = currentTrip(tripId);
  return trip ? `${trip.source} ← ${trip.destination} · ${displayDate(trip.date)} ${trip.time}` : "رحلة";
}

function statusLabel(status) {
  if (status === "confirmed") return ["مؤكد", "confirmed"];
  if (status === "rejected") return ["مرفوض - راجع الدعم", "rejected"];
  return ["قيد مراجعة التحويل", "pending"];
}

function cancellationOpen(trip) {
  const departure = new Date(`${trip.date}T${trip.time}`);
  return (departure.getTime() - Date.now()) >= 60 * 60 * 1000;
}

async function loadMyRecords() {
  if (!sessionUser) return;
  try {
    const data = await request("/api/my");
    const records = [
      ...data.bookings.map(item => ({ ...item, type: "booking" })),
      ...data.subscriptions.map(item => ({ ...item, type: "subscription" }))
    ].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    byId("my-list").innerHTML = records.length ? records.map(item => {
      const [label, className] = statusLabel(item.paymentStatus);
      const plan = item.type === "subscription" ? ` · ${item.plan === "yearly" ? "سنوي" : "شهري"}` : ` · مقعد ${item.seat}`;
      const cancel = item.type === "booking" && cancellationOpen(currentTrip(item.tripId) || {})
        ? `<button class="button secondary" data-cancel-booking="${escapeHtml(item.id)}">إلغاء الحجز</button>` : "";
      return `<article class="my-card"><div><b>${item.type === "subscription" ? "اشتراك" : "حجز"} ${escapeHtml(item.id)}</b><small>${escapeHtml(tripDescription(item.tripId))}${plan}</small></div><div>المبلغ<strong> ${money(item.amount)}</strong><small>${escapeHtml(item.paymentMethod)}</small></div><span class="status ${className}">${label}</span>${cancel}</article>`;
    }).join("") : `<p class="notice">لا توجد حجوزات أو اشتراكات حتى الآن.</p>`;
  } catch (error) {
    byId("my-list").innerHTML = `<p class="notice">${escapeHtml(error.message)}</p>`;
  }
}

async function cancelOwnBooking(bookingId) {
  if (!confirm("هل تريد إلغاء الحجز؟")) return;
  try {
    await request("/api/bookings/cancel", { method: "POST", body: JSON.stringify({ bookingId }) });
    showToast("تم إلغاء الحجز.");
    await Promise.all([loadMyRecords(), loadTrips()]);
  } catch (error) {
    showToast(error.message, true);
  }
}

function normalizeQuestion(value) {
  return value.toLocaleLowerCase("ar").normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

const cityAliases = {
  cairo: ["cairo", "القاهرة", "قاهره"],
  alexandria: ["alexandria", "الاسكندرية", "اسكندرية"],
  tanta: ["tanta", "طنطا"],
  mansoura: ["mansoura", "المنصورة", "منصورة"],
};

function assistantMatches(question) {
  const normalized = normalizeQuestion(question);
  const requestedCities = Object.entries(cityAliases)
    .filter(([, aliases]) => aliases.some(alias => normalized.includes(normalizeQuestion(alias))))
    .map(([key]) => key);
  const routeCity = value => Object.entries(cityAliases)
    .find(([key, aliases]) => normalizeQuestion(value).includes(key)
      || aliases.some(alias => normalizeQuestion(alias) === normalizeQuestion(value)))?.[0];
  const upcoming = trips.filter(trip => new Date(`${trip.date}T${trip.time}`) > new Date());
  if (!requestedCities.length) return upcoming.slice(0, 4);
  return upcoming.filter(trip => {
    const route = [routeCity(trip.source), routeCity(trip.destination)];
    return requestedCities.every(city => route.includes(city));
  });
}

function addAssistantMessage(content, isUser = false, html = false) {
  const message = document.createElement("div");
  message.className = `assistant-message${isUser ? " user" : ""}`;
  if (html) message.innerHTML = content;
  else message.textContent = content;
  byId("customer-assistant-messages").append(message);
  byId("customer-assistant-messages").scrollTop = byId("customer-assistant-messages").scrollHeight;
}

function respondToAssistant(question) {
  const offerSubscriptions = /اشتراك|اشترك|شهري|شهريا|سنوي|سنه|monthly|yearly|subscription/.test(normalizeQuestion(question));
  const matches = assistantMatches(question);
  if (!matches.length) {
    addAssistantMessage("لم أجد رحلة قادمة للخط ده. جرّب اسم مدينة أخرى أو اسألني عن كل الرحلات.");
    return;
  }
  const intro = offerSubscriptions ? "دي الأسعار وخيارات الاشتراك للخط:" : "دي الرحلات والأسعار المتاحة:";
  const cards = matches.map(trip => `<article class="assistant-trip">
    <b>${escapeHtml(trip.source)} ← ${escapeHtml(trip.destination)}</b>
    <small>${escapeHtml(displayDate(trip.date))} · ${escapeHtml(trip.time)} · ${trip.seatsAvailable} مقعد متاح</small>
    <strong>الرحلة: ${money(trip.price)}</strong>
    <small>شهري: ${money(trip.monthlyPrice)} · سنوي: ${money(trip.yearlyPrice)}</small>
    <div><button class="button primary" data-assistant-book="${escapeHtml(trip.id)}" ${bookingsEnabled && trip.seatsAvailable ? "" : "disabled"}>احجز</button>
    ${offerSubscriptions ? `<button class="button secondary" data-assistant-subscribe="${escapeHtml(trip.id)}" ${bookingsEnabled ? "" : "disabled"}>اشتراك</button>` : ""}</div>
  </article>`).join("");
  addAssistantMessage(`<p>${intro}</p>${cards}`, false, true);
}

function openCustomerAssistant() {
  const panel = byId("customer-assistant-panel");
  panel.classList.remove("hidden");
  byId("customer-assistant-toggle").setAttribute("aria-expanded", "true");
  if (!panel.dataset.greeted) {
    addAssistantMessage("أهلاً! أقدر أساعدك تلاقي خط مناسب وتشوف سعر الرحلة أو الاشتراك. اكتب اسم المدينة أو اسألني عن كل الرحلات.");
    panel.dataset.greeted = "true";
  }
  byId("customer-assistant-input").focus();
}

function closeCustomerAssistant() {
  byId("customer-assistant-panel").classList.add("hidden");
  byId("customer-assistant-toggle").setAttribute("aria-expanded", "false");
}

async function loadTrips() {
  const data = await request("/api/trips");
  trips = data.trips;
  bookingsEnabled = data.bookingsEnabled;
  renderStops(data.trips, data.alexandriaStops);
  renderTrips();
}

async function initialize() {
  try {
    const [session, config] = await Promise.all([
      request("/api/session"),
      request("/api/payment-options"),
    ]);
    sessionUser = session.user?.role === "passenger" ? session.user : null;
    csrfToken.value = sessionUser ? session.csrfToken : "";
    paymentConfig = config;
    byId("visa-note").textContent = config.visaNote;
    await loadTrips();
    updateAccountUI();
  } catch (error) {
    byId("trip-grid").innerHTML = `<p class="notice">تعذر الاتصال بالخادم: ${escapeHtml(error.message)}</p>`;
  }
}

document.addEventListener("click", event => {
  const booking = event.target.closest("[data-book-trip]");
  if (booking) openBooking(booking.dataset.bookTrip);
  const subscription = event.target.closest("[data-subscribe-trip]");
  if (subscription) openSubscription(subscription.dataset.subscribeTrip);
  const assistantBooking = event.target.closest("[data-assistant-book]");
  if (assistantBooking) openBooking(assistantBooking.dataset.assistantBook);
  const assistantSubscription = event.target.closest("[data-assistant-subscribe]");
  if (assistantSubscription) openSubscription(assistantSubscription.dataset.assistantSubscribe);
  const cancel = event.target.closest("[data-cancel-booking]");
  if (cancel) cancelOwnBooking(cancel.dataset.cancelBooking);
});
document.querySelectorAll("[data-auth-mode]").forEach(button =>
  button.addEventListener("click", () => setAuthMode(button.dataset.authMode)));
byId("account-open").addEventListener("click", () => byId("account-dialog").showModal());
byId("account-form").addEventListener("submit", submitAccount);
byId("customer-assistant-toggle").addEventListener("click", openCustomerAssistant);
byId("customer-assistant-close").addEventListener("click", closeCustomerAssistant);
byId("customer-assistant-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = byId("customer-assistant-input");
  const question = input.value.trim();
  if (!question) return;
  addAssistantMessage(question, true);
  input.value = "";
  respondToAssistant(question);
});
byId("booking-form").addEventListener("submit", submitBooking);
byId("subscription-form").addEventListener("submit", submitSubscription);
byId("booking-form").elements.paymentMethod.addEventListener("change", updateBookingPayment);
byId("subscription-form").elements.tripId.addEventListener("change", updateSubscriptionPrice);
byId("subscription-form").elements.plan.addEventListener("change", updateSubscriptionPrice);
byId("subscription-form").elements.paymentMethod.addEventListener("change", updateSubscriptionPrice);
byId("logout-button").addEventListener("click", async () => {
  try {
    await request("/api/logout", { method: "POST", body: "{}" });
    sessionUser = null;
    csrfToken.value = "";
    updateAccountUI();
    showToast("تم تسجيل الخروج.");
  } catch (error) {
    showToast(error.message, true);
  }
});
byId("reload-trips").addEventListener("click", () => loadTrips().catch(error => showToast(error.message, true)));
byId("help-link").href = "tel:+201000000001";
setAuthMode("login");
initialize();
