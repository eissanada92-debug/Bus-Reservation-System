"use strict";

// Replace these demo contacts with the company's real details before public use.
const COMPANY = {
  name: "SmartBus Travel",
  address: "12 Tahrir Square, Downtown Cairo, Egypt",
  phone: "+20 10 0000 0000",
  supportPhone: "+20 10 0000 0001",
  supervisorName: "Ahmed Hassan",
  supervisorPhone: "+20 10 0000 0011",
  cancellationNoticeMinutes: 60
};
const PAYMENT_LABELS = {
  cash: "Cash",
  vodafone_cash: "Vodafone Cash",
  instapay: "InstaPay",
  visa: "Visa (record only)"
};
let state = initialState();
let adminCsrfToken = "";
let receiptMetadata = [];
const viewTitles = {
  overview: "Overview",
  trips: "Trips",
  bookings: "Bookings",
  payments: "Payment receipts",
  subscriptions: "Subscriptions",
  buses: "Fleet",
  waitlist: "Waitlist",
  reports: "Reports"
};
function localDateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function renderSubscriptionDetails() {
  const trip = getTrip(document.getElementById("subscription-trip-select").value);
  const plan = document.getElementById("subscription-plan").value;
  const details = document.getElementById("subscription-trip-details");
  const preview = document.getElementById("subscription-price-preview");
  if (!trip) {
    details.innerHTML = "";
    preview.textContent = "Create a trip and set its subscription prices first.";
    return;
  }
  const price = plan === "yearly" ? trip.yearlyPrice : trip.monthlyPrice;
  details.innerHTML = `<span>Assigned supervisor</span><strong>${escapeHtml(trip.supervisorName)}</strong><a href="tel:${escapeHtml(trip.supervisorPhone)}">${escapeHtml(trip.supervisorPhone)}</a>`;
  preview.textContent = `${plan === "yearly" ? "Yearly" : "Monthly"} subscription: ${formatMoney(price)}`;
}

function initialState() {
  return {
    buses: [
      { id: "BUS-101", model: "Mercedes Tourismo", capacity: 40 },
      { id: "BUS-202", model: "Volvo 9700", capacity: 35 },
      { id: "BUS-303", model: "Scania Touring", capacity: 45 }
    ],
    trips: [
      { id: "TRIP-1", source: "Cairo", destination: "Alexandria", date: localDateOffset(1), time: "09:00", busId: "BUS-101", seats: 40, price: 250, monthlyPrice: 4500, yearlyPrice: 48000, supervisorName: COMPANY.supervisorName, supervisorPhone: COMPANY.supervisorPhone },
      { id: "TRIP-2", source: "Tanta", destination: "Cairo", date: localDateOffset(2), time: "11:30", busId: "BUS-202", seats: 35, price: 150, monthlyPrice: 2700, yearlyPrice: 28800, supervisorName: "Mona Ali", supervisorPhone: "+20 10 0000 0012" },
      { id: "TRIP-3", source: "Mansoura", destination: "Alexandria", date: localDateOffset(3), time: "14:00", busId: "BUS-303", seats: 45, price: 220, monthlyPrice: 3960, yearlyPrice: 42240, supervisorName: "Omar Samir", supervisorPhone: "+20 10 0000 0013" }
    ],
    bookings: [],
    subscriptions: [],
    waitlists: {},
    cancellations: []
  };
}

async function saveState() {
  const response = await fetch("/api/admin/state", {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": adminCsrfToken
    },
    body: JSON.stringify(state)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not save SmartBus data.");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function makeId(prefix) {
  const randomPart = window.crypto?.randomUUID
    ? window.crypto.randomUUID().replaceAll("-", "").slice(0, 8)
    : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${randomPart.toUpperCase()}`;
}

function getTrip(tripId) {
  return state.trips.find(trip => trip.id === tripId);
}

function getBus(busId) {
  return state.buses.find(bus => bus.id === busId);
}

function bookingsForTrip(tripId) {
  return state.bookings.filter(booking => booking.tripId === tripId
    && booking.paymentStatus !== "rejected");
}

function bookedSeats(tripId) {
  return new Set(bookingsForTrip(tripId).map(booking => Number(booking.seat)));
}

function seatsLeft(trip) {
  return Math.max(0, Number(trip.seats) - bookingsForTrip(trip.id)
    .filter(booking => booking.paymentStatus !== "rejected").length);
}

function departureTime(trip) {
  const [year, month, day] = trip.date.split("-").map(Number);
  const [hours, minutes] = trip.time.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes, 0, 0);
}

function cancellationDetails(trip) {
  const departure = departureTime(trip);
  const cutoff = new Date(departure.getTime() - COMPANY.cancellationNoticeMinutes * 60_000);
  const minutesUntilDeparture = (departure.getTime() - Date.now()) / 60_000;
  return { cutoff, allowed: minutesUntilDeparture >= COMPANY.cancellationNoticeMinutes };
}

function formatTime(date) {
  return new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(date);
}

function formatMoney(value) {
  return `${Number(value || 0).toLocaleString("en-EG", { maximumFractionDigits: 2 })} EGP`;
}

function subscriptionIsActive(subscription) {
  const today = localDateOffset(0);
  return !["pending", "rejected"].includes(subscription.paymentStatus)
    && subscription.startDate <= today && subscription.endDate >= today;
}

function subscriptionStatus(subscription) {
  const today = localDateOffset(0);
  if (subscription.startDate > today) return "Upcoming";
  return subscription.endDate >= today ? "Active" : "Expired";
}

function isUpcoming(trip) {
  return departureTime(trip).getTime() > Date.now();
}

function showToast(message, type = "success") {
  const region = document.getElementById("toast-region");
  const toast = document.createElement("div");
  toast.className = `toast${type === "error" ? " error" : ""}`;
  toast.textContent = message;
  region.append(toast);
  window.setTimeout(() => toast.remove(), 3400);
}

async function runAction(action) {
  const previous = structuredClone(state);
  try {
    action();
    await saveState();
    renderAll();
  } catch (error) {
    state = previous;
    renderAll();
    showToast(error instanceof Error ? error.message : "Something went wrong.", "error");
  }
}

function setView(view) {
  if (!viewTitles[view]) return;
  document.querySelectorAll(".view").forEach(section => {
    section.classList.toggle("active", section.id === `view-${view}`);
  });
  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  document.getElementById("current-breadcrumb").textContent = viewTitles[view];
  if (view === "waitlist") renderWaitlists();
  if (view === "reports") renderReports();
  if (view === "payments") renderPayments();
}

function formatDate(dateValue) {
  if (!dateValue) return "—";
  const [year, month, day] = dateValue.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" })
    .format(new Date(year, month - 1, day));
}

function relativeTime(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} day ago`;
}

function tripStatus(trip) {
  const remaining = seatsLeft(trip);
  if (remaining === 0) return { text: "Fully booked", className: "full" };
  if (remaining <= Math.ceil(trip.seats * 0.15)) return { text: "Filling fast", className: "sold" };
  return { text: "Scheduled", className: "scheduled" };
}

function tripCell(trip) {
  return `<span class="trip-cell"><strong>${escapeHtml(trip.source)}<span class="route-arrow">→</span>${escapeHtml(trip.destination)}</strong><small>${escapeHtml(trip.id)}</small></span>`;
}

function dateCell(trip) {
  return `<span class="date-cell"><strong>${formatDate(trip.date)}</strong><small>${escapeHtml(trip.time)}</small></span>`;
}

function badge(trip) {
  const status = tripStatus(trip);
  return `<span class="status-pill ${status.className}">${status.text}</span>`;
}

function renderOverview() {
  const upcoming = state.trips.filter(isUpcoming).sort((a, b) =>
    `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const totalSeats = state.trips.reduce((sum, trip) => sum + Number(trip.seats), 0);
  const occupied = state.bookings.filter(booking => booking.paymentStatus !== "rejected").length;
  const available = Math.max(0, totalSeats - occupied);
  const occupancy = totalSeats ? Math.round(occupied / totalSeats * 100) : 0;
  document.getElementById("metric-trips").textContent = String(state.trips.length);
  document.getElementById("metric-bookings").textContent = String(occupied);
  document.getElementById("metric-seats").textContent = String(available);
  document.getElementById("metric-occupancy").textContent = String(occupancy);
  document.getElementById("occupancy-progress").style.width = `${occupancy}%`;
  document.getElementById("trip-nav-count").textContent = String(upcoming.length);

  const upcomingBody = document.getElementById("upcoming-trips-body");
  const upcomingEmpty = document.getElementById("upcoming-empty");
  upcomingBody.innerHTML = upcoming.slice(0, 4).map(trip => {
    const bus = getBus(trip.busId);
    return `<tr><td>${tripCell(trip)}</td><td>${dateCell(trip)}</td><td><span class="bus-mini">${escapeHtml(bus?.id ?? trip.busId)}</span></td><td><span class="seat-count">${seatsLeft(trip)} / ${trip.seats}</span></td><td>${formatMoney(trip.price)}</td><td>${badge(trip)}</td></tr>`;
  }).join("");
  upcomingEmpty.classList.toggle("hidden", upcoming.length > 0);

  const recent = [...state.bookings].sort((a, b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 4);
  const activity = document.getElementById("activity-list");
  activity.innerHTML = recent.map(booking => {
    const trip = getTrip(booking.tripId);
    const initials = booking.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
    return `<div class="activity-item"><span class="activity-avatar">${escapeHtml(initials)}</span><span class="activity-copy"><strong>${escapeHtml(booking.name)}</strong><small>${escapeHtml(booking.id)} · ${escapeHtml(trip?.source ?? "")} to ${escapeHtml(trip?.destination ?? "")}</small></span><span class="activity-time">${relativeTime(booking.createdAt)}</span></div>`;
  }).join("");
  document.getElementById("activity-empty").classList.toggle("hidden", recent.length > 0);
  renderPopularRoutes();
}

function renderPopularRoutes() {
  const routeCounts = new Map();
  for (const booking of state.bookings) {
    const trip = getTrip(booking.tripId);
    if (!trip) continue;
    const label = `${trip.source} → ${trip.destination}`;
    routeCounts.set(label, (routeCounts.get(label) ?? 0) + 1);
  }
  const sorted = [...routeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const max = Math.max(1, ...sorted.map(item => item[1]));
  const container = document.getElementById("popular-routes");
  container.innerHTML = sorted.length ? sorted.map(([route, count]) =>
    `<div class="route-row"><span class="route-label">${escapeHtml(route)}</span><span class="route-volume">${count} ${count === 1 ? "booking" : "bookings"}</span><div class="route-track"><span style="width:${Math.max(8, count / max * 100)}%"></span></div></div>`
  ).join("") : `<div class="empty-state"><span>⌁</span><strong>No route data yet</strong><small>Bookings will populate this chart.</small></div>`;
}

function renderTrips() {
  const query = document.getElementById("trip-search").value.trim().toLowerCase();
  const filter = document.getElementById("trip-filter").value;
  const trips = state.trips.filter(trip => {
    const matchesText = !query || [trip.id, trip.source, trip.destination, trip.busId]
      .some(value => String(value).toLowerCase().includes(query));
    const matchesFilter = filter === "all" || (filter === "today"
      ? trip.date === localDateOffset(0) : isUpcoming(trip));
    return matchesText && matchesFilter;
  }).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  document.getElementById("trips-body").innerHTML = trips.map(trip => {
    const bus = getBus(trip.busId);
    return `<tr><td>${tripCell(trip)}</td><td>${dateCell(trip)}</td><td><span class="bus-mini">${escapeHtml(bus?.id ?? trip.busId)}</span></td><td><span class="supervisor-cell"><strong>${escapeHtml(trip.supervisorName)}</strong><a href="tel:${escapeHtml(trip.supervisorPhone)}">${escapeHtml(trip.supervisorPhone)}</a></span></td><td><span class="seat-count">${seatsLeft(trip)} available</span></td><td>${formatMoney(trip.price)}</td><td>${badge(trip)}</td><td><button class="row-action" data-action="edit-trip-prices" data-id="${escapeHtml(trip.id)}">Prices</button><button class="row-action danger" data-action="delete-trip" data-id="${escapeHtml(trip.id)}">Delete</button></td></tr>`;
  }).join("");
  document.getElementById("trips-empty").classList.toggle("hidden", trips.length > 0);
}

function renderBookings() {
  const query = document.getElementById("booking-search").value.trim().toLowerCase();
  const filter = document.getElementById("booking-filter").value;
  const bookings = [...state.bookings].filter(booking => {
    const trip = getTrip(booking.tripId);
    const searchable = [booking.id, booking.name, booking.phone, booking.nationalId,
      booking.tripId, trip?.source, trip?.destination].filter(Boolean).join(" ").toLowerCase();
    return (!query || searchable.includes(query))
      && (filter === "all" || (trip && isUpcoming(trip)));
  }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  document.getElementById("bookings-body").innerHTML = bookings.map(booking => {
    const trip = getTrip(booking.tripId);
    const passengerInitials = booking.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
    const cancellation = trip ? cancellationDetails(trip) : { allowed: false, cutoff: null };
    const cancelCell = cancellation.allowed
      ? `<button class="row-action danger" data-action="cancel-booking" data-id="${escapeHtml(booking.id)}" title="Cancellation closes at ${formatTime(cancellation.cutoff)}">Cancel</button>`
      : `<button class="row-action locked" disabled title="Cancellation is closed during the final hour before departure">Locked</button>`;
    const paymentStatus = booking.paymentStatus ?? "confirmed";
    const paymentStatusLabel = paymentStatus === "pending" ? " · Pending review"
      : paymentStatus === "rejected" ? " · Rejected" : "";
    return `<tr><td><strong>${escapeHtml(booking.id)}</strong></td><td><span class="activity-copy"><strong><span class="activity-avatar" style="display:inline-grid;vertical-align:middle;margin-right:6px">${escapeHtml(passengerInitials)}</span>${escapeHtml(booking.name)}</strong></span></td><td>${trip ? `${escapeHtml(trip.source)} → ${escapeHtml(trip.destination)}<small style="display:block;margin-top:3px;color:#9aa2b0">${escapeHtml(trip.date)} · ${escapeHtml(trip.supervisorName)}</small>` : escapeHtml(booking.tripId)}</td><td><span class="queue-position">#${escapeHtml(booking.seat)}</span></td><td>${formatMoney(booking.amount ?? trip?.price)}</td><td>${escapeHtml(PAYMENT_LABELS[booking.paymentMethod] ?? PAYMENT_LABELS.cash)}${paymentStatusLabel ? `<small style="display:block;color:#9a782e">${paymentStatusLabel}</small>` : ""}</td><td>${escapeHtml(booking.phone)}</td><td>${relativeTime(booking.createdAt)}</td><td>${cancelCell}</td></tr>`;
  }).join("");
  document.getElementById("bookings-empty").classList.toggle("hidden", bookings.length > 0);
}

function renderSubscriptions() {
  const query = document.getElementById("subscription-search").value.trim().toLowerCase();
  const filter = document.getElementById("subscription-filter").value;
  const supervisorFilter = document.getElementById("subscription-supervisor-filter").value;
  const subscriptions = state.subscriptions.filter(subscription => {
    const trip = getTrip(subscription.tripId);
    const status = subscription.paymentStatus === "pending" ? "Pending payment review"
      : subscription.paymentStatus === "rejected" ? "Payment rejected" : subscriptionStatus(subscription);
    const searchable = [subscription.name, subscription.phone, subscription.nationalId,
      trip?.source, trip?.destination, trip?.supervisorName].filter(Boolean).join(" ").toLowerCase();
    return (!query || searchable.includes(query))
      && (!supervisorFilter || trip?.supervisorName === supervisorFilter)
      && (filter === "all" || status.toLowerCase() === filter);
  }).sort((a, b) => a.name.localeCompare(b.name));
  document.getElementById("subscriptions-body").innerHTML = subscriptions.map(subscription => {
    const trip = getTrip(subscription.tripId);
    const status = subscriptionStatus(subscription);
    const initials = subscription.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
    const statusClass = status === "Active" ? "scheduled" : status === "Upcoming" ? "sold" : "full";
    return `<tr><td><span class="activity-copy"><strong><span class="activity-avatar" style="display:inline-grid;vertical-align:middle;margin-right:6px">${escapeHtml(initials)}</span>${escapeHtml(subscription.name)}</strong><small style="display:block;margin:4px 0 0 34px;color:#9aa2b0">${escapeHtml(subscription.nationalId)}</small></span></td><td><a href="tel:${escapeHtml(subscription.phone)}">${escapeHtml(subscription.phone)}</a></td><td>${trip ? `${escapeHtml(trip.source)} → ${escapeHtml(trip.destination)}` : escapeHtml(subscription.tripId)}</td><td>${subscription.plan === "yearly" ? "Yearly" : "Monthly"}</td><td>${formatMoney(subscription.amount)}</td><td>${formatDate(subscription.endDate)}</td><td>${trip ? `<span class="supervisor-cell"><strong>${escapeHtml(trip.supervisorName)}</strong><a href="tel:${escapeHtml(trip.supervisorPhone)}">${escapeHtml(trip.supervisorPhone)}</a></span>` : "—"}</td><td><span class="status-pill ${statusClass}">${status}</span></td></tr>`;
  }).join("");
  document.getElementById("subscriptions-empty").classList.toggle("hidden", subscriptions.length > 0);
  const active = state.subscriptions.filter(subscriptionIsActive);
  document.getElementById("subscription-summary").innerHTML = [
    ["Active subscribers", active.length],
    ["Monthly plans", active.filter(subscription => subscription.plan === "monthly").length],
    ["Yearly plans", active.filter(subscription => subscription.plan === "yearly").length],
    ["Monthly plan value", formatMoney(active.filter(subscription => subscription.plan === "monthly")
      .reduce((sum, subscription) => sum + Number(subscription.amount || 0), 0))],
    ["Yearly plan value", formatMoney(active.filter(subscription => subscription.plan === "yearly")
      .reduce((sum, subscription) => sum + Number(subscription.amount || 0), 0))]
  ].map(([label, value]) => `<article class="report-stat"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></article>`).join("");
}

function renderPayments() {
  const pending = [
    ...state.bookings.filter(item => item.paymentStatus === "pending").map(item => ({ ...item, type: "booking" })),
    ...state.subscriptions.filter(item => item.paymentStatus === "pending").map(item => ({ ...item, type: "subscription" }))
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  document.getElementById("payment-nav-count").textContent = String(pending.length);
  const receiptById = new Map(receiptMetadata.map(receipt => [receipt.targetId, receipt]));
  const container = document.getElementById("payment-review-list");
  container.innerHTML = pending.length ? pending.map(item => {
    const trip = getTrip(item.tripId);
    const receipt = receiptById.get(item.id);
    const description = item.type === "subscription"
      ? `${item.plan === "yearly" ? "Yearly" : "Monthly"} subscription`
      : `Seat ${escapeHtml(item.seat)}`;
    return `<article class="payment-review-card"><div class="payment-review-info"><span class="payment-state">AWAITING MANUAL CHECK</span><strong>${escapeHtml(item.name)} · ${escapeHtml(item.id)}</strong><span>${item.type === "subscription" ? "Subscription" : "Booking"} · ${description}</span><span>${escapeHtml(trip ? `${trip.source} → ${trip.destination}` : item.tripId)}</span><span>${formatMoney(item.amount)} · ${escapeHtml(PAYMENT_LABELS[item.paymentMethod] ?? item.paymentMethod)}</span><span>${escapeHtml(item.phone)}</span></div>${receipt ? `<a href="/api/admin/receipt/${encodeURIComponent(item.id)}" target="_blank" rel="noopener noreferrer"><img src="/api/admin/receipt/${encodeURIComponent(item.id)}" alt="Transfer receipt for ${escapeHtml(item.id)}"></a>` : `<div class="payment-review-empty">No receipt image is available. Contact the passenger before reviewing.</div>`}<div class="payment-review-actions"><button class="primary-button" data-review-payment="approve" data-id="${escapeHtml(item.id)}" ${receipt ? "" : "disabled"}>Approve after verifying transfer</button><button class="secondary-button" data-review-payment="reject" data-id="${escapeHtml(item.id)}">Reject and release</button></div></article>`;
  }).join("") : `<div class="payment-review-empty">No receipts waiting for review.</div>`;
}

async function loadAdminState() {
  const response = await fetch("/api/admin/state", { credentials: "same-origin", cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load admin data.");
  state = data;
  const receiptsResponse = await fetch("/api/admin/receipts", { credentials: "same-origin", cache: "no-store" });
  const receiptsData = await receiptsResponse.json();
  if (!receiptsResponse.ok) throw new Error(receiptsData.error || "Could not load payment receipts.");
  receiptMetadata = receiptsData.receipts;
  renderAll();
}

async function reviewPayment(targetId, decision) {
  const response = await fetch(`/api/admin/receipt/${encodeURIComponent(targetId)}/${decision}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": adminCsrfToken },
    body: "{}"
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not review this payment.");
  await loadAdminState();
  showToast(decision === "approve" ? "Payment approved; the reservation is confirmed."
    : "Payment rejected; the reservation seat is released.");
}

function renderFleet() {
  const grid = document.getElementById("fleet-grid");
  grid.innerHTML = state.buses.map(bus => {
    const trips = state.trips.filter(trip => trip.busId === bus.id);
    const activeTrips = trips.filter(isUpcoming).length;
    return `<article class="fleet-card"><div class="fleet-card-top"><span class="fleet-icon">▰</span><span class="trend green">IN FLEET</span></div><h3>${escapeHtml(bus.id)}</h3><p>${escapeHtml(bus.model)}</p><div class="fleet-capacity"><span>Passenger capacity</span><strong>${bus.capacity} seats</strong></div><div class="progress-track"><span class="progress-fill" style="width:${Math.min(100, trips.length ? trips.reduce((sum, trip) => sum + bookingsForTrip(trip.id).length / trip.seats, 0) / trips.length * 100 : 0)}%"></span></div><div class="fleet-trip-count">${activeTrips} upcoming ${activeTrips === 1 ? "trip" : "trips"} · ${trips.length} total</div><div class="fleet-card-actions"><button class="row-action danger" data-action="delete-bus" data-id="${escapeHtml(bus.id)}">Remove bus</button></div></article>`;
  }).join("");
  document.getElementById("fleet-empty").classList.toggle("hidden", state.buses.length > 0);
}

function renderWaitlists() {
  const total = Object.values(state.waitlists).reduce((sum, queue) => sum + queue.length, 0);
  document.getElementById("waitlist-total").textContent = `${total} waiting`;
  const tripsWithQueue = state.trips.filter(trip => (state.waitlists[trip.id] ?? []).length);
  const content = document.getElementById("waitlist-content");
  if (!tripsWithQueue.length) {
    content.innerHTML = `<div class="empty-state"><span>☷</span><strong>Everyone has a seat</strong><small>Passengers will appear here when a full trip gets a waiting list.</small></div>`;
    return;
  }
  content.innerHTML = tripsWithQueue.map(trip => {
    const queue = state.waitlists[trip.id];
    return `<div class="waitlist-trip"><div class="waitlist-trip-header"><span><strong>${escapeHtml(trip.source)} → ${escapeHtml(trip.destination)}</strong><small>${escapeHtml(trip.id)} · ${formatDate(trip.date)} at ${escapeHtml(trip.time)}</small></span><span class="queue-pill">${queue.length} waiting</span></div>${queue.map((person, index) => `<div class="queue-passenger"><span class="queue-position">${index + 1}</span><span class="queue-passenger-name">${escapeHtml(person.name)}${index === 0 ? ' <span class="trend green">NEXT UP</span>' : ""}</span><span class="queue-passenger-contact">${escapeHtml(person.phone)}</span></div>`).join("")}</div>`;
  }).join("");
}

function renderReports() {
  const totalCapacity = state.trips.reduce((sum, trip) => sum + Number(trip.seats), 0);
  const occupied = state.bookings.filter(booking => booking.paymentStatus !== "rejected").length;
  const totalSeatsLeft = Math.max(0, totalCapacity - occupied);
  const occupancy = totalCapacity ? Math.round(occupied / totalCapacity * 100) : 0;
  const average = state.trips.length ? (occupied / state.trips.length).toFixed(1) : "0";
  const stats = [
    ["Total fleet", state.buses.length],
    ["Trips scheduled", state.trips.length],
    ["Total capacity", totalCapacity],
    ["Average bookings per trip", average],
    ["Active bookings", occupied],
    ["Seats still available", totalSeatsLeft],
    ["Overall occupancy", `${occupancy}%`],
    ["Passengers waiting", Object.values(state.waitlists).reduce((sum, queue) => sum + queue.length, 0)]
  ];
  document.getElementById("report-cards").innerHTML = stats.map(([label, value]) =>
    `<article class="report-stat"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></article>`
  ).join("");

  const routeCounts = new Map();
  for (const booking of state.bookings) {
    const trip = getTrip(booking.tripId);
    if (!trip) continue;
    const route = `${trip.source} → ${trip.destination}`;
    routeCounts.set(route, (routeCounts.get(route) ?? 0) + 1);
  }
  const routes = [...routeCounts.entries()].sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...routes.map(([, count]) => count));
  document.getElementById("route-report").innerHTML = routes.length
    ? routes.map(([route, count]) => `<div class="report-route"><strong>${escapeHtml(route)}</strong><span class="report-route-track"><span style="width:${count / max * 100}%"></span></span><span class="report-route-count">${count} bookings</span></div>`).join("")
    : `<div class="empty-state"><span>▥</span><strong>No report data yet</strong><small>Create bookings to see route performance.</small></div>`;
}

function refreshTripSelects() {
  const busSelect = document.getElementById("trip-bus-select");
  const oldBus = busSelect.value;
  busSelect.innerHTML = state.buses.length
    ? state.buses.map(bus => `<option value="${escapeHtml(bus.id)}">${escapeHtml(bus.id)} · ${escapeHtml(bus.model)} (${bus.capacity} seats)</option>`).join("")
    : `<option value="">Add a bus first</option>`;
  if (state.buses.some(bus => bus.id === oldBus)) busSelect.value = oldBus;

  const tripSelect = document.getElementById("booking-trip-select");
  const oldTrip = tripSelect.value;
  tripSelect.innerHTML = state.trips.length
    ? state.trips.map(trip => `<option value="${escapeHtml(trip.id)}">${escapeHtml(trip.source)} → ${escapeHtml(trip.destination)} · ${formatDate(trip.date)} · ${formatMoney(trip.price)} · ${seatsLeft(trip)} seats left</option>`).join("")
    : `<option value="">Create a trip first</option>`;
  if (state.trips.some(trip => trip.id === oldTrip)) tripSelect.value = oldTrip;
  renderSeatPicker();

  const subscriptionTripSelect = document.getElementById("subscription-trip-select");
  const oldSubscriptionTrip = subscriptionTripSelect.value;
  subscriptionTripSelect.innerHTML = state.trips.length
    ? state.trips.map(trip => `<option value="${escapeHtml(trip.id)}">${escapeHtml(trip.source)} → ${escapeHtml(trip.destination)} · monthly ${formatMoney(trip.monthlyPrice)} · yearly ${formatMoney(trip.yearlyPrice)}</option>`).join("")
    : `<option value="">Create a trip first</option>`;
  if (state.trips.some(trip => trip.id === oldSubscriptionTrip)) subscriptionTripSelect.value = oldSubscriptionTrip;
  const supervisorSelect = document.getElementById("subscription-supervisor-filter");
  const oldSupervisor = supervisorSelect.value;
  const supervisors = [...new Set(state.trips.map(trip => trip.supervisorName).filter(Boolean))].sort();
  supervisorSelect.innerHTML = `<option value="">All supervisors</option>${supervisors.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}`;
  if (supervisors.includes(oldSupervisor)) supervisorSelect.value = oldSupervisor;
  renderSubscriptionDetails();
}

function renderSeatPicker() {
  const selectedTrip = getTrip(document.getElementById("booking-trip-select").value);
  const grid = document.getElementById("seat-grid");
  const hidden = document.getElementById("booking-seat-number");
  const selectedNumber = Number(hidden.value);
  if (!selectedTrip) {
    grid.innerHTML = `<div class="seat-empty">Create a trip before choosing a seat.</div>`;
    hidden.value = "";
    document.getElementById("trip-support-card").innerHTML = "";
    return;
  }
  document.getElementById("trip-support-card").innerHTML =
    `<span>Trip fare</span><strong>${formatMoney(selectedTrip.price)}</strong><span>Trip supervisor</span><strong>${escapeHtml(selectedTrip.supervisorName)}</strong><a href="tel:${escapeHtml(selectedTrip.supervisorPhone)}">${escapeHtml(selectedTrip.supervisorPhone)}</a>`;
  const taken = bookedSeats(selectedTrip.id);
  grid.innerHTML = seatsLeft(selectedTrip) ? Array.from({ length: selectedTrip.seats }, (_, index) => {
    const seat = index + 1;
    const isTaken = taken.has(seat);
    const isSelected = selectedNumber === seat && !isTaken;
    return `<button type="button" class="seat-button${isSelected ? " selected" : ""}" data-seat="${seat}" ${isTaken ? "disabled" : ""} aria-label="Seat ${seat}${isTaken ? ", booked" : ""}">${seat}</button>`;
  }).join("") : `<div class="seat-empty">This trip is fully booked. Join its waiting list below.</div>`;
  if (selectedNumber && taken.has(selectedNumber)) hidden.value = "";
}

function renderCompanyDetails() {
  const addressLink = document.getElementById("company-address");
  document.getElementById("company-name").textContent = COMPANY.name;
  addressLink.textContent = COMPANY.address;
  addressLink.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(COMPANY.address)}`;

  const companyPhoneLink = document.getElementById("company-phone-link");
  companyPhoneLink.textContent = COMPANY.phone;
  companyPhoneLink.href = `tel:${COMPANY.phone.replace(/[^\d+]/g, "")}`;

  const supportLink = document.getElementById("company-support-link");
  supportLink.textContent = COMPANY.supportPhone;
  supportLink.href = `tel:${COMPANY.supportPhone.replace(/[^\d+]/g, "")}`;
}

function normalizeAssistantText(value) {
  return value.toLocaleLowerCase("ar")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CITY_ALIASES = {
  cairo: ["cairo", "القاهرة", "قاهره"],
  alexandria: ["alexandria", "الاسكندرية", "اسكندرية", "الإسكندرية"],
  tanta: ["tanta", "طنطا"],
  mansoura: ["mansoura", "المنصورة", "منصورة"]
};

function assistantTripsForQuestion(question) {
  const normalized = normalizeAssistantText(question);
  const aliases = Object.entries(CITY_ALIASES)
    .filter(([, values]) => values.some(alias => normalized.includes(normalizeAssistantText(alias))))
    .map(([city]) => city);
  const cityKey = city => {
    const normalizedCity = normalizeAssistantText(city);
    return Object.entries(CITY_ALIASES).find(([key, values]) =>
      normalizedCity.includes(key) || values.some(alias => normalizedCity === normalizeAssistantText(alias)))?.[0];
  };
  const upcoming = state.trips.filter(isUpcoming);
  if (!aliases.length) return upcoming.slice(0, 5);
  return upcoming.filter(trip => {
    const routeCities = [cityKey(trip.source), cityKey(trip.destination)];
    return aliases.every(alias => routeCities.includes(alias));
  });
}

function addAssistantMessage(text, role = "assistant", html = false) {
  const messages = document.getElementById("assistant-messages");
  const message = document.createElement("div");
  message.className = `assistant-message ${role}`;
  if (html) message.innerHTML = text;
  else message.textContent = text;
  messages.append(message);
  messages.scrollTop = messages.scrollHeight;
}

function assistantTripCards(trips, offerSubscriptions) {
  if (!trips.length) return `<p>I couldn't find an upcoming trip for that route. Try another city or ask me to show all routes.</p>`;
  return `<p>${offerSubscriptions ? "Here are the route fares and subscription options:" : "Here are the available upcoming routes and fares:"}</p>${trips.map(trip => {
    const subscriptionAction = offerSubscriptions
      ? `<button type="button" class="assistant-action secondary-button" data-ai-subscribe="${escapeHtml(trip.id)}">Subscribe</button>`
      : "";
    return `<article class="assistant-trip"><strong>${escapeHtml(trip.source)} → ${escapeHtml(trip.destination)}</strong><small>${formatDate(trip.date)} · ${escapeHtml(trip.time)} · ${seatsLeft(trip)} seats left</small><span>Single trip: ${formatMoney(trip.price)}</span><small>Monthly: ${formatMoney(trip.monthlyPrice)} · Yearly: ${formatMoney(trip.yearlyPrice)}</small><div><button type="button" class="assistant-action primary-button" data-ai-book="${escapeHtml(trip.id)}">Book a seat</button>${subscriptionAction}</div></article>`;
  }).join("")}`;
}

function answerAssistant(question) {
  const normalized = normalizeAssistantText(question);
  const trips = assistantTripsForQuestion(question);
  const wantsSubscription = /اشتراك|اشترك|شهري|شهر|سنوي|سنه|yearly|monthly|subscription/.test(normalized);
  addAssistantMessage(assistantTripCards(trips, wantsSubscription), "assistant", true);
}

function openAssistant() {
  const panel = document.getElementById("assistant-panel");
  panel.classList.remove("hidden");
  document.getElementById("assistant-toggle").setAttribute("aria-expanded", "true");
  if (!panel.dataset.greeted) {
    addAssistantMessage("أهلاً! أقدر أساعدك تختار الرحلة وأعرفك السعر، أو أشرح الاشتراك الشهري والسنوي. اكتب اسم المدينة أو اسألني عن كل الرحلات.");
    panel.dataset.greeted = "true";
  }
  document.getElementById("assistant-input").focus();
}

function closeAssistant() {
  document.getElementById("assistant-panel").classList.add("hidden");
  document.getElementById("assistant-toggle").setAttribute("aria-expanded", "false");
}

function openBookingForTrip(tripId) {
  openModal("booking-modal");
  const select = document.getElementById("booking-trip-select");
  if (!state.trips.some(trip => trip.id === tripId)) throw new Error("That trip is no longer available.");
  select.value = tripId;
  document.getElementById("booking-seat-number").value = "";
  renderSeatPicker();
}

function openSubscriptionForTrip(tripId) {
  setView("subscriptions");
  openModal("subscription-modal");
  document.getElementById("subscription-trip-select").value = tripId;
  renderSubscriptionDetails();
}

function openPricingModal(tripId) {
  const trip = getTrip(tripId);
  if (!trip) throw new Error("That trip could not be found.");
  const form = document.getElementById("pricing-form");
  form.elements.tripId.value = trip.id;
  form.elements.price.value = trip.price;
  form.elements.monthlyPrice.value = trip.monthlyPrice;
  form.elements.yearlyPrice.value = trip.yearlyPrice;
  document.getElementById("pricing-route-label").textContent = `${trip.source} → ${trip.destination}`;
  openModal("pricing-modal");
}

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  refreshTripSelects();
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  modal.querySelector("input:not([type=hidden]), select")?.focus({ preventScroll: true });
}

function closeModals() {
  document.querySelectorAll(".modal-backdrop.open").forEach(modal => {
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  });
  document.body.style.overflow = "";
}

function addBus(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  runAction(() => {
    const id = String(data.get("busId")).trim();
    const model = String(data.get("model")).trim();
    const capacity = Number(data.get("capacity"));
    if (!id || !model || !Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
      throw new Error("Enter a bus ID, model and capacity from 1 to 200.");
    }
    if (state.buses.some(bus => bus.id.toLowerCase() === id.toLowerCase())) {
      throw new Error("A bus with this ID already exists.");
    }
    state.buses.push({ id, model, capacity });
    form.reset();
    closeModals();
    showToast(`${id} was added to the fleet.`);
  });
}

function addTrip(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  runAction(() => {
    const id = String(data.get("tripId")).trim();
    const source = String(data.get("source")).trim();
    const destination = String(data.get("destination")).trim();
    const busId = String(data.get("busId"));
    const date = String(data.get("date"));
    const time = String(data.get("time"));
    const price = Number(data.get("price"));
    const monthlyPrice = Number(data.get("monthlyPrice"));
    const yearlyPrice = Number(data.get("yearlyPrice"));
    const bus = getBus(busId);
    if (!id || !source || !destination || !date || !time || !bus) {
      throw new Error("Complete all trip details and select a bus.");
    }
    if (![price, monthlyPrice, yearlyPrice].every(value => Number.isFinite(value) && value >= 0)) {
      throw new Error("Enter valid non-negative trip, monthly and yearly prices.");
    }
    const departure = new Date(`${date}T${time}`);
    if (!Number.isFinite(departure.getTime())
      || departure.getTime() - Date.now() < COMPANY.cancellationNoticeMinutes * 60_000) {
      throw new Error("Schedule the trip at least one hour from now.");
    }
    const supervisorName = String(data.get("supervisorName")).trim();
    const supervisorPhone = String(data.get("supervisorPhone")).trim();
    if (!supervisorName || !/^[+()\d\s-]{7,24}$/.test(supervisorPhone)) {
      throw new Error("Enter the trip supervisor's name and phone number.");
    }
    if (state.trips.some(trip => trip.id.toLowerCase() === id.toLowerCase())) {
      throw new Error("A trip with this ID already exists.");
    }
    state.trips.push({
      id, source, destination, date, time, busId, seats: Number(bus.capacity),
      price, monthlyPrice, yearlyPrice, supervisorName, supervisorPhone
    });
    state.waitlists[id] = [];
    form.reset();
    closeModals();
    showToast(`Trip ${id} is ready for bookings.`);
  });
}

function addSubscriptionMonths(dateValue, months) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const result = new Date(year, month - 1, 1);
  result.setMonth(result.getMonth() + months);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, lastDay));
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, "0")}-${String(result.getDate()).padStart(2, "0")}`;
}

function submitSubscription(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  runAction(() => {
    const trip = getTrip(String(data.get("tripId")));
    const name = String(data.get("name")).trim();
    const phone = String(data.get("phone")).trim();
    const nationalId = String(data.get("nationalId")).trim();
    const startDate = String(data.get("startDate"));
    const plan = String(data.get("plan"));
    const paymentMethod = String(data.get("paymentMethod"));
    if (!trip) throw new Error("Select a route for this subscription.");
    if (!name || !phone || !nationalId || !startDate) {
      throw new Error("Enter the passenger's name, phone, ID and subscription start date.");
    }
    if (!["monthly", "yearly"].includes(plan)) throw new Error("Choose a monthly or yearly plan.");
    if (!Object.hasOwn(PAYMENT_LABELS, paymentMethod)) throw new Error("Choose a listed payment method.");
    if (!Number.isFinite(new Date(`${startDate}T00:00:00`).getTime())) throw new Error("Enter a valid start date.");
    const duplicate = state.subscriptions.some(subscription => subscription.tripId === trip.id
      && subscription.nationalId.toLowerCase() === nationalId.toLowerCase()
      && subscriptionIsActive(subscription));
    if (duplicate) throw new Error("This passenger already has an active subscription on this route.");
    const amount = Number(plan === "yearly" ? trip.yearlyPrice : trip.monthlyPrice);
    state.subscriptions.push({
      id: makeId("SUB"), tripId: trip.id, name, phone, nationalId, plan, amount,
      paymentMethod, startDate, endDate: addSubscriptionMonths(startDate, plan === "yearly" ? 12 : 1),
      createdAt: new Date().toISOString()
    });
    form.reset();
    document.getElementById("subscription-form").elements.startDate.value = localDateOffset(0);
    closeModals();
    showToast(`${name}'s ${plan} subscription was saved.`);
  });
}

function updateTripPrices(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  runAction(() => {
    const trip = getTrip(String(data.get("tripId")));
    const price = Number(data.get("price"));
    const monthlyPrice = Number(data.get("monthlyPrice"));
    const yearlyPrice = Number(data.get("yearlyPrice"));
    if (!trip) throw new Error("That trip could not be found.");
    if (![price, monthlyPrice, yearlyPrice].every(value => Number.isFinite(value) && value >= 0)) {
      throw new Error("Prices must be valid non-negative amounts in EGP.");
    }
    trip.price = price;
    trip.monthlyPrice = monthlyPrice;
    trip.yearlyPrice = yearlyPrice;
    closeModals();
    showToast(`Prices updated for ${trip.source} → ${trip.destination}.`);
  });
}

function createBooking(tripId, passenger, seatNumber, paymentMethod = "cash") {
  const trip = getTrip(tripId);
  const bus = trip && getBus(trip.busId);
  if (!trip || !bus) throw new Error("Select an available trip.");
  if (!isUpcoming(trip)) throw new Error("Bookings are closed because this trip has already departed.");
  if (!passenger.name || !passenger.phone || !passenger.nationalId) {
    throw new Error("Enter the passenger's name, phone and ID.");
  }
  const seat = Number(seatNumber);
  if (!Number.isInteger(seat) || seat < 1 || seat > trip.seats) {
    throw new Error("Choose a valid seat.");
  }
  if (!Object.hasOwn(PAYMENT_LABELS, paymentMethod)) {
    throw new Error("Choose one of the listed payment methods.");
  }
  if (bookedSeats(tripId).has(seat)) throw new Error("That seat has already been booked.");
  if (state.bookings.some(booking => booking.tripId === tripId
    && booking.nationalId.toLowerCase() === passenger.nationalId.toLowerCase())) {
    throw new Error("This passenger already has a booking on this trip.");
  }
  const booking = {
    id: makeId("BK"),
    tripId,
    seat,
    name: passenger.name.trim(),
    phone: passenger.phone.trim(),
    nationalId: passenger.nationalId.trim(),
    paymentMethod,
    amount: Number(trip.price || 0),
    createdAt: new Date().toISOString()
  };
  state.bookings.push(booking);
  return booking;
}

function submitBooking(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  runAction(() => {
    const booking = createBooking(String(data.get("tripId")), {
      name: String(data.get("name")).trim(),
      phone: String(data.get("phone")).trim(),
      nationalId: String(data.get("nationalId")).trim()
    }, document.getElementById("booking-seat-number").value, String(data.get("paymentMethod")));
    form.reset();
    document.getElementById("booking-seat-number").value = "";
    closeModals();
    showToast(`Booking confirmed · ${booking.id}`);
  });
}

function cancelBooking(bookingId) {
  const index = state.bookings.findIndex(booking => booking.id === bookingId);
  if (index < 0) throw new Error("Booking not found.");
  const booking = state.bookings[index];
  const trip = getTrip(booking.tripId);
  if (!trip) throw new Error("The trip for this booking could not be found.");
  const cancellation = cancellationDetails(trip);
  if (!cancellation.allowed) {
    throw new Error(`Cancellation is closed less than one hour before departure. Cutoff was ${formatDate(trip.date)} at ${formatTime(cancellation.cutoff)}.`);
  }
  const [cancelledBooking] = state.bookings.splice(index, 1);
  state.cancellations.push(cancelledBooking);
  const queue = state.waitlists[cancelledBooking.tripId] ?? [];
  if (trip && queue.length) {
    const passenger = queue.shift();
    const newBooking = createBooking(trip.id, passenger, cancelledBooking.seat);
    return `${cancelledBooking.name}'s booking was cancelled. ${passenger.name} got the available seat (${newBooking.id}).`;
  }
  return `Booking ${cancelledBooking.id} was cancelled. Seat ${cancelledBooking.seat} is now available.`;
}

function joinWaitlist(event) {
  event.preventDefault();
  const form = document.getElementById("booking-form");
  const data = new FormData(form);
  runAction(() => {
    const tripId = String(data.get("tripId"));
    const trip = getTrip(tripId);
    if (!trip) throw new Error("Select a trip first.");
    if (!isUpcoming(trip)) throw new Error("The trip has already departed.");
    if (seatsLeft(trip) > 0) throw new Error("Seats are available. Choose one instead of joining the waitlist.");
    const passenger = {
      name: String(data.get("name")).trim(),
      phone: String(data.get("phone")).trim(),
      nationalId: String(data.get("nationalId")).trim()
    };
    if (!passenger.name || !passenger.phone || !passenger.nationalId) {
      throw new Error("Enter the passenger's name, phone and ID first.");
    }
    if (state.bookings.some(booking => booking.tripId === tripId
      && booking.nationalId.toLowerCase() === passenger.nationalId.toLowerCase())) {
      throw new Error("This passenger already has a booking on this trip.");
    }
    const queue = state.waitlists[tripId] ?? (state.waitlists[tripId] = []);
    if (queue.some(entry => entry.nationalId.toLowerCase() === passenger.nationalId.toLowerCase())) {
      throw new Error("This passenger is already on the waiting list.");
    }
    queue.push(passenger);
    form.reset();
    document.getElementById("booking-seat-number").value = "";
    closeModals();
    showToast(`${passenger.name} joined the waiting list at position ${queue.length}.`);
  });
}

function deleteTrip(tripId) {
  if (state.bookings.some(booking => booking.tripId === tripId)) {
    throw new Error("Cancel this trip's bookings before deleting it.");
  }
  state.trips = state.trips.filter(trip => trip.id !== tripId);
  delete state.waitlists[tripId];
  showToast(`Trip ${tripId} was deleted.`);
}

function deleteBus(busId) {
  if (state.trips.some(trip => trip.busId === busId)) {
    throw new Error("This bus is assigned to a trip. Delete its trips before removing it.");
  }
  state.buses = state.buses.filter(bus => bus.id !== busId);
  showToast(`${busId} was removed from the fleet.`);
}

function exportData() {
  const blob = new Blob([JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2)], {
    type: "application/json"
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `smartbus-backup-${localDateOffset(0)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast("Your SmartBus backup has been downloaded.");
}

function renderAll() {
  const bookingToggle = document.getElementById("booking-toggle");
  bookingToggle.textContent = state.bookingsEnabled ? "Pause bookings" : "Enable bookings";
  bookingToggle.classList.toggle("booking-open", Boolean(state.bookingsEnabled));
  renderOverview();
  renderTrips();
  renderBookings();
  renderSubscriptions();
  renderFleet();
  renderWaitlists();
  refreshTripSelects();
  document.getElementById("today-label").textContent = new Intl.DateTimeFormat("en", {
    weekday: "short", month: "short", day: "numeric"
  }).format(new Date());
  renderCompanyDetails();
  renderPayments();
}

async function initializeAdmin() {
  const error = document.getElementById("admin-login-error");
  try {
    const response = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
    const session = await response.json();
    if (session.user?.role === "admin") {
      adminCsrfToken = session.csrfToken;
      await enterAdmin(session.user);
      return;
    }
    if (session.user?.role === "passenger") {
      error.textContent = "Passenger accounts cannot access the admin dashboard. Sign out from the passenger page first.";
      return;
    }
    document.getElementById("admin-login-screen").classList.remove("hidden");
  } catch {
    document.getElementById("admin-login-screen").classList.remove("hidden");
    error.textContent = "SmartBus server is not running. Start smartbus_server.py, then reload this page.";
  }
}

async function enterAdmin(user) {
  await loadAdminState();
  document.getElementById("admin-login-screen").classList.add("hidden");
  document.getElementById("admin-app").classList.remove("hidden");
  const profileName = document.querySelector(".profile strong");
  if (profileName) profileName.textContent = user.display_name || user.username;
  const profileRole = document.querySelector(".profile small");
  if (profileRole) profileRole.textContent = "Administrator";
}

document.getElementById("admin-login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = document.getElementById("admin-login-error");
  error.textContent = "";
  const data = new FormData(form);
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: String(data.get("username")).trim(),
        password: String(data.get("password"))
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Sign-in failed.");
    if (result.user.role !== "admin") {
      await fetch("/api/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": result.csrfToken },
        body: "{}"
      });
      throw new Error("This sign-in is for passenger accounts. Use the passenger booking page.");
    }
    adminCsrfToken = result.csrfToken;
    await enterAdmin(result.user);
  } catch (loginError) {
    error.textContent = loginError instanceof Error ? loginError.message : "Sign-in failed.";
  }
});

document.getElementById("admin-logout").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": adminCsrfToken },
      body: "{}"
    });
    if (!response.ok) throw new Error("Could not sign out.");
    window.location.reload();
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not sign out.", "error");
  }
});

document.getElementById("booking-toggle").addEventListener("click", () => {
  runAction(() => {
    state.bookingsEnabled = !state.bookingsEnabled;
    showToast(state.bookingsEnabled
      ? "Bookings are open to passengers."
      : "New bookings and subscriptions are paused.");
  });
});

document.addEventListener("click", event => {
  const nav = event.target.closest("[data-view]");
  if (nav) {
    setView(nav.dataset.view);
    return;
  }
  const navigate = event.target.closest("[data-navigate]");
  if (navigate) {
    setView(navigate.dataset.navigate);
    return;
  }
  const opener = event.target.closest("[data-open-modal]");
  if (opener) {
    openModal(opener.dataset.openModal);
    return;
  }
  const assistantBook = event.target.closest("[data-ai-book]");
  if (assistantBook) {
    try {
      openBookingForTrip(assistantBook.dataset.aiBook);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not open this booking.", "error");
    }
    return;
  }
  const assistantSubscribe = event.target.closest("[data-ai-subscribe]");
  if (assistantSubscribe) {
    openSubscriptionForTrip(assistantSubscribe.dataset.aiSubscribe);
    return;
  }
  if (event.target.closest("[data-close-modal]")) {
    closeModals();
    return;
  }
  if (event.target.classList.contains("modal-backdrop")) {
    closeModals();
    return;
  }
  const seat = event.target.closest("[data-seat]");
  if (seat) {
    document.getElementById("booking-seat-number").value = seat.dataset.seat;
    renderSeatPicker();
    return;
  }
  const action = event.target.closest("[data-action]");
  if (action) {
    const id = action.dataset.id;
    if (action.dataset.action === "review-payment") {
      reviewPayment(id, action.dataset.decision).catch(error =>
        showToast(error instanceof Error ? error.message : "Payment review failed.", "error"));
      return;
    }
    if (action.dataset.action === "edit-trip-prices") {
      try {
        openPricingModal(id);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Could not edit this trip's prices.", "error");
      }
      return;
    }
    runAction(() => {
      if (action.dataset.action === "cancel-booking") showToast(cancelBooking(id));
      if (action.dataset.action === "delete-trip") deleteTrip(id);
      if (action.dataset.action === "delete-bus") deleteBus(id);
    });
  }
});

document.getElementById("bus-form").addEventListener("submit", addBus);
document.getElementById("trip-form").addEventListener("submit", addTrip);
document.getElementById("booking-form").addEventListener("submit", submitBooking);
document.getElementById("subscription-form").addEventListener("submit", submitSubscription);
document.getElementById("pricing-form").addEventListener("submit", updateTripPrices);
document.getElementById("booking-trip-select").addEventListener("change", () => {
  document.getElementById("booking-seat-number").value = "";
  renderSeatPicker();
});
document.getElementById("join-waitlist-button").addEventListener("click", joinWaitlist);
document.getElementById("trip-search").addEventListener("input", renderTrips);
document.getElementById("trip-filter").addEventListener("change", renderTrips);
document.getElementById("booking-search").addEventListener("input", renderBookings);
document.getElementById("booking-filter").addEventListener("change", renderBookings);
document.getElementById("subscription-search").addEventListener("input", renderSubscriptions);
document.getElementById("subscription-filter").addEventListener("change", renderSubscriptions);
document.getElementById("subscription-supervisor-filter").addEventListener("change", renderSubscriptions);
document.getElementById("refresh-payments").addEventListener("click", () =>
  loadAdminState().catch(error => showToast(error.message, "error")));
document.getElementById("payment-review-list").addEventListener("click", event => {
  const button = event.target.closest("[data-review-payment]");
  if (!button) return;
  reviewPayment(button.dataset.id, button.dataset.reviewPayment)
    .catch(error => showToast(error instanceof Error ? error.message : "Payment review failed.", "error"));
});
document.getElementById("subscription-trip-select").addEventListener("change", renderSubscriptionDetails);
document.getElementById("subscription-plan").addEventListener("change", renderSubscriptionDetails);
document.getElementById("assistant-toggle").addEventListener("click", openAssistant);
document.getElementById("assistant-close").addEventListener("click", closeAssistant);
document.getElementById("assistant-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = document.getElementById("assistant-input");
  const question = input.value.trim();
  if (!question) return;
  addAssistantMessage(question, "user");
  input.value = "";
  answerAssistant(question);
});
document.getElementById("subscription-form").elements.startDate.value = localDateOffset(0);
window.setInterval(renderBookings, 30_000);
document.getElementById("export-button").addEventListener("click", exportData);
document.getElementById("report-export-button").addEventListener("click", exportData);
document.getElementById("today-trips-button").addEventListener("click", () => {
  document.getElementById("trip-filter").value = "today";
  setView("trips");
  renderTrips();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") closeModals();
});
window.addEventListener("storage", event => {
  if (event.key === STORAGE_KEY && event.newValue) {
    window.location.reload();
  }
});

initializeAdmin();
