package com.busreservation.model;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class Trip {
    private String tripId;
    private String source;
    private String destination;
    private LocalDate departureDate;
    private LocalTime departureTime;
    private String busId;
    private Seat[] seats = new Seat[0];

    public Trip(String tripId, String source, String destination,
               LocalDate departureDate, LocalTime departureTime, String busId) {
        this.tripId = tripId;
        this.source = source;
        this.destination = destination;
        this.departureDate = departureDate;
        this.departureTime = departureTime;
        this.busId = busId;
    }

    public void initializeSeats(int capacity) {
        if (capacity < 0) {
            throw new IllegalArgumentException("Seat capacity cannot be negative.");
        }
        seats = new Seat[capacity];
        for (int i = 0; i < capacity; i++) {
            seats[i] = new Seat(i + 1);
        }
    }

    public Seat getSeatByNumber(int seatNumber) {
        return seatNumber < 1 || seatNumber > seats.length ? null : seats[seatNumber - 1];
    }

    public List<Integer> getAvailableSeatNumbers() {
        List<Integer> result = new ArrayList<>();
        for (Seat seat : seats) {
            if (seat.isAvailable()) {
                result.add(seat.getSeatNumber());
            }
        }
        return result;
    }

    public String getTripId() {
        return tripId;
    }

    public void setTripId(String tripId) {
        this.tripId = tripId;
    }

    public String getSource() {
        return source;
    }

    public void setSource(String source) {
        this.source = source;
    }

    public String getDestination() {
        return destination;
    }

    public void setDestination(String destination) {
        this.destination = destination;
    }

    public LocalDate getDepartureDate() {
        return departureDate;
    }

    public void setDepartureDate(LocalDate departureDate) {
        this.departureDate = departureDate;
    }

    public LocalTime getDepartureTime() {
        return departureTime;
    }

    public void setDepartureTime(LocalTime departureTime) {
        this.departureTime = departureTime;
    }

    public String getBusId() {
        return busId;
    }

    public void setBusId(String busId) {
        this.busId = busId;
    }

    public List<Seat> getSeats() {
        return new ArrayList<>(Arrays.asList(seats));
    }

    public void setSeats(List<Seat> seats) {
        this.seats = seats.toArray(new Seat[0]);
    }

    public String getRouteText() {
        return source + " -> " + destination;
    }

    @Override
    public String toString() {
        return tripId + " | " + source + " -> " + destination + " | " +
                departureDate + " | " + departureTime;
    }
}