package com.busreservation.model;

import java.time.LocalDate;

public class Booking {
    private String bookingId;
    private String tripId;
    private String source;
    private String destination;
    private LocalDate departureDate;
    private int seatNumber;
    private String passengerName;
    private String phone;
    private String nationalId;

    public Booking(String bookingId, String tripId, String source, String destination,
                   LocalDate departureDate, int seatNumber, String passengerName,
                   String phone, String nationalId) {
        this.bookingId = bookingId;
        this.tripId = tripId;
        this.source = source;
        this.destination = destination;
        this.departureDate = departureDate;
        this.seatNumber = seatNumber;
        this.passengerName = passengerName;
        this.phone = phone;
        this.nationalId = nationalId;
    }

    public String getBookingId() {
        return bookingId;
    }

    public void setBookingId(String bookingId) {
        this.bookingId = bookingId;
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

    public int getSeatNumber() {
        return seatNumber;
    }

    public void setSeatNumber(int seatNumber) {
        this.seatNumber = seatNumber;
    }

    public String getPassengerName() {
        return passengerName;
    }

    public void setPassengerName(String passengerName) {
        this.passengerName = passengerName;
    }

    public String getPhone() {
        return phone;
    }

    public void setPhone(String phone) {
        this.phone = phone;
    }

    public String getNationalId() {
        return nationalId;
    }

    public void setNationalId(String nationalId) {
        this.nationalId = nationalId;
    }

    @Override
    public String toString() {
        return bookingId + " | " + tripId + " | " + passengerName + " | Seat " + seatNumber;
    }
}