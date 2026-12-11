package com.busreservation.service;

import com.busreservation.model.Booking;
import com.busreservation.model.Bus;
import com.busreservation.model.Seat;
import com.busreservation.model.SeatStatus;
import com.busreservation.model.Trip;
import com.busreservation.model.WaitlistEntry;
import com.busreservation.structures.CancellationStack;
import com.busreservation.structures.CustomArray;
import com.busreservation.structures.ReservationLinkedList;
import com.busreservation.structures.WaitingQueue;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public class ReservationSystem {
    private final CustomArray<Bus> buses = new CustomArray<>();
    private final CustomArray<Trip> trips = new CustomArray<>();
    private final ReservationLinkedList bookings = new ReservationLinkedList();
    private final CancellationStack<Booking> cancelledBookings = new CancellationStack<>();
    private final Map<String, WaitingQueue<WaitlistEntry>> waitingLists = new HashMap<>();

    public void addBus(Bus bus) {
        if (bus == null || isBlank(bus.getBusId()) || isBlank(bus.getModel())) {
            throw new IllegalArgumentException("Bus ID and model are required.");
        }
        if (bus.getCapacity() <= 0) {
            throw new IllegalArgumentException("Bus capacity must be greater than zero.");
        }
        if (getBus(bus.getBusId()) != null) {
            throw new IllegalArgumentException("A bus with this ID already exists.");
        }
        buses.add(bus);
    }

    public boolean deleteBus(String busId) {
        for (int i = 0; i < buses.size(); i++) {
            Bus bus = buses.get(i);
            if (bus.getBusId().equalsIgnoreCase(busId)) {
                for (Trip trip : getAllTrips()) {
                    if (trip.getBusId().equalsIgnoreCase(bus.getBusId())) {
                        throw new IllegalArgumentException("Cannot delete a bus assigned to a trip.");
                    }
                }
                buses.removeAt(i);
                return true;
            }
        }
        return false;
    }

    public List<Bus> searchBuses(String query) {
        List<Bus> matches = new ArrayList<>();
        if (query == null) {
            return matches;
        }
        String normalized = query.trim().toLowerCase();
        for (Bus bus : buses.toList()) {
            if (bus.getBusId().toLowerCase().contains(normalized)
                    || bus.getModel().toLowerCase().contains(normalized)) {
                matches.add(bus);
                continue;
            }
            for (Trip trip : getAllTrips()) {
                if (trip.getBusId().equalsIgnoreCase(bus.getBusId())
                        && (trip.getSource().toLowerCase().contains(normalized)
                        || trip.getDestination().toLowerCase().contains(normalized))) {
                    matches.add(bus);
                    break;
                }
            }
        }
        return matches;
    }

    public Bus getLargestBus() {
        Bus largest = null;
        for (Bus bus : buses.toList()) {
            if (largest == null || bus.getCapacity() > largest.getCapacity()) {
                largest = bus;
            }
        }
        return largest;
    }

    public Bus getSmallestBus() {
        Bus smallest = null;
        for (Bus bus : buses.toList()) {
            if (smallest == null || bus.getCapacity() < smallest.getCapacity()) {
                smallest = bus;
            }
        }
        return smallest;
    }

    public void addTrip(Trip trip) {
        if (trip == null || isBlank(trip.getTripId()) || isBlank(trip.getSource())
                || isBlank(trip.getDestination()) || trip.getDepartureDate() == null
                || trip.getDepartureTime() == null) {
            throw new IllegalArgumentException("All trip details are required.");
        }
        if (getTrip(trip.getTripId()) != null) {
            throw new IllegalArgumentException("A trip with this ID already exists.");
        }
        Bus bus = getBus(trip.getBusId());
        if (bus == null) {
            throw new IllegalArgumentException("Bus with ID " + trip.getBusId() + " does not exist.");
        }
        trip.initializeSeats(bus.getCapacity());
        trips.add(trip);
        waitingLists.put(trip.getTripId(), new WaitingQueue<>());
    }

    public List<Bus> getAllBuses() {
        return buses.toList();
    }

    public List<Trip> getAllTrips() {
        return trips.toList();
    }

    public List<Booking> getAllBookings() {
        return bookings.toList();
    }

    public List<Integer> getAvailableSeats(String tripId) {
        Trip trip = getTrip(tripId);
        return trip == null ? new ArrayList<>() : trip.getAvailableSeatNumbers();
    }

    public Booking bookSeat(String tripId, String passengerName, String phone, String nationalId,
                            int seatNumber) {
        validatePassenger(passengerName, phone, nationalId);
        Trip trip = getTrip(tripId);
        if (trip == null) {
            throw new IllegalArgumentException("Trip not found.");
        }
        Seat seat = trip.getSeatByNumber(seatNumber);
        if (seat == null) {
            throw new IllegalArgumentException("Seat number is invalid.");
        }
        if (!seat.isAvailable()) {
            throw new IllegalArgumentException("Seat already booked.");
        }

        Booking booking = createBooking(trip, passengerName.trim(), phone.trim(),
                nationalId.trim(), seatNumber);
        seat.setStatus(SeatStatus.BOOKED);
        seat.setPassengerName(booking.getPassengerName());
        bookings.add(booking);
        return booking;
    }

    public void joinWaitingList(String tripId, String passengerName, String phone, String nationalId) {
        validatePassenger(passengerName, phone, nationalId);
        Trip trip = getTrip(tripId);
        if (trip == null) {
            throw new IllegalArgumentException("Trip not found.");
        }
        if (!trip.getAvailableSeatNumbers().isEmpty()) {
            throw new IllegalArgumentException("Seats are available; book a seat instead.");
        }
        for (WaitlistEntry entry : getWaitingList(tripId)) {
            if (entry.getPassengerName().equalsIgnoreCase(passengerName.trim())) {
                throw new IllegalArgumentException("This passenger is already on the waiting list.");
            }
        }
        waitingLists.get(tripId).enqueue(
                new WaitlistEntry(tripId, passengerName.trim(), phone.trim(), nationalId.trim()));
    }

    public List<WaitlistEntry> getWaitingList(String tripId) {
        WaitingQueue<WaitlistEntry> queue = waitingLists.get(tripId);
        return queue == null ? new ArrayList<>() : queue.toList();
    }

    public String cancelBooking(String bookingId) {
        Booking booking = bookings.findById(bookingId);
        if (booking == null) {
            throw new IllegalArgumentException("Booking not found.");
        }
        Trip trip = getTrip(booking.getTripId());
        Seat seat = trip == null ? null : trip.getSeatByNumber(booking.getSeatNumber());
        if (seat == null) {
            throw new IllegalStateException("The booking seat could not be found.");
        }
        bookings.remove(bookingId);
        cancelledBookings.push(booking);

        WaitlistEntry nextPassenger = waitingLists.get(trip.getTripId()).dequeue();
        if (nextPassenger == null) {
            seat.setStatus(SeatStatus.AVAILABLE);
            seat.setPassengerName("");
            return "Booking cancelled; seat " + seat.getSeatNumber() + " is now available.";
        }

        Booking promoted = createBooking(trip, nextPassenger.getPassengerName(),
                nextPassenger.getPhone(), nextPassenger.getNationalId(), seat.getSeatNumber());
        seat.setStatus(SeatStatus.BOOKED);
        seat.setPassengerName(promoted.getPassengerName());
        bookings.add(promoted);
        return "Booking cancelled; " + promoted.getPassengerName()
                + " was promoted from the waiting list (booking " + promoted.getBookingId() + ").";
    }

    public Booking undoLastCancellation() {
        Booking cancelled = cancelledBookings.peek();
        if (cancelled == null) {
            throw new IllegalArgumentException("There is no cancellation to undo.");
        }
        Trip trip = getTrip(cancelled.getTripId());
        Seat seat = trip == null ? null : trip.getSeatByNumber(cancelled.getSeatNumber());
        if (seat == null || !seat.isAvailable()) {
            throw new IllegalArgumentException(
                    "Cannot undo: the cancelled seat has already been assigned or is unavailable.");
        }

        cancelledBookings.pop();
        seat.setStatus(SeatStatus.BOOKED);
        seat.setPassengerName(cancelled.getPassengerName());
        bookings.add(cancelled);
        return cancelled;
    }

    public Booking findBookingById(String bookingId) {
        return bookings.findById(bookingId);
    }

    public List<Booking> findBookingByPassengerName(String passengerName) {
        List<Booking> matches = new ArrayList<>();
        if (passengerName == null) {
            return matches;
        }
        for (Booking booking : bookings.toList()) {
            if (booking.getPassengerName().equalsIgnoreCase(passengerName.trim())) {
                matches.add(booking);
            }
        }
        return matches;
    }

    public List<Booking> findBookings(String query) {
        List<Booking> matches = new ArrayList<>();
        if (query == null) {
            return matches;
        }
        String normalized = query.trim().toLowerCase();
        for (Booking booking : bookings.toList()) {
            if (booking.getBookingId().toLowerCase().contains(normalized)
                    || booking.getPassengerName().toLowerCase().contains(normalized)
                    || booking.getTripId().toLowerCase().contains(normalized)
                    || booking.getPhone().toLowerCase().contains(normalized)
                    || booking.getNationalId().toLowerCase().contains(normalized)) {
                matches.add(booking);
            }
        }
        return matches;
    }

    public Map<String, Integer> getRouteStatistics() {
        Map<String, Integer> routeStats = new HashMap<>();
        for (Booking booking : bookings.toList()) {
            String route = booking.getSource() + " -> " + booking.getDestination();
            routeStats.put(route, routeStats.getOrDefault(route, 0) + 1);
        }
        return routeStats;
    }

    public Map<String, Object> getSystemStats() {
        int totalCapacity = 0;
        int availableSeats = 0;
        int maximumBookings = 0;
        int minimumBookings = trips.size() == 0 ? 0 : Integer.MAX_VALUE;
        for (Bus bus : getAllBuses()) {
            totalCapacity += bus.getCapacity();
        }
        for (Trip trip : getAllTrips()) {
            int available = trip.getAvailableSeatNumbers().size();
            int tripBookings = trip.getSeats().size() - available;
            availableSeats += available;
            maximumBookings = Math.max(maximumBookings, tripBookings);
            minimumBookings = Math.min(minimumBookings, tripBookings);
        }
        Map<String, Object> stats = new HashMap<>();
        stats.put("totalBuses", buses.size());
        stats.put("totalCapacity", totalCapacity);
        stats.put("totalTrips", trips.size());
        stats.put("totalBookings", bookings.size());
        stats.put("availableSeats", availableSeats);
        stats.put("occupiedSeats", bookings.size());
        stats.put("maxBookingsPerTrip", maximumBookings);
        stats.put("minBookingsPerTrip", minimumBookings);
        return stats;
    }

    public Trip getTrip(String tripId) {
        if (tripId == null) {
            return null;
        }
        for (Trip trip : trips.toList()) {
            if (trip.getTripId().equalsIgnoreCase(tripId)) {
                return trip;
            }
        }
        return null;
    }

    public Bus getBus(String busId) {
        if (busId == null) {
            return null;
        }
        for (Bus bus : buses.toList()) {
            if (bus.getBusId().equalsIgnoreCase(busId)) {
                return bus;
            }
        }
        return null;
    }

    private Booking createBooking(Trip trip, String name, String phone, String nationalId, int seatNumber) {
        String bookingId = "BK-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        return new Booking(bookingId, trip.getTripId(), trip.getSource(), trip.getDestination(),
                trip.getDepartureDate(), seatNumber, name, phone, nationalId);
    }

    private void validatePassenger(String name, String phone, String nationalId) {
        if (isBlank(name) || isBlank(phone) || isBlank(nationalId)) {
            throw new IllegalArgumentException("Passenger name, phone, and national ID are required.");
        }
    }

    private boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
