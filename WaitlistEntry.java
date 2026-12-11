package com.busreservation.model;

public class WaitlistEntry {
    private final String tripId;
    private final String passengerName;
    private final String phone;
    private final String nationalId;

    public WaitlistEntry(String tripId, String passengerName, String phone, String nationalId) {
        this.tripId = tripId;
        this.passengerName = passengerName;
        this.phone = phone;
        this.nationalId = nationalId;
    }

    public String getTripId() {
        return tripId;
    }

    public String getPassengerName() {
        return passengerName;
    }

    public String getPhone() {
        return phone;
    }

    public String getNationalId() {
        return nationalId;
    }
}
