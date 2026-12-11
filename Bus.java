package com.busreservation.model;

public class Bus {
    private String busId;
    private int capacity;
    private String model;

    public Bus(String busId, int capacity, String model) {
        this.busId = busId;
        this.capacity = capacity;
        this.model = model;
    }

    public String getBusId() {
        return busId;
    }

    public void setBusId(String busId) {
        this.busId = busId;
    }

    public int getCapacity() {
        return capacity;
    }

    public void setCapacity(int capacity) {
        this.capacity = capacity;
    }

    public String getModel() {
        return model;
    }

    public void setModel(String model) {
        this.model = model;
    }

    @Override
    public String toString() {
        return busId + " | " + model + " | " + capacity + " seats";
    }
}