package com.busreservation.structures;

import com.busreservation.model.Booking;
import java.util.ArrayList;
import java.util.List;

public class ReservationLinkedList {
    private static class Node {
        private final Booking booking;
        private Node next;

        private Node(Booking booking) {
            this.booking = booking;
        }
    }

    private Node head;
    private int size;

    public void add(Booking booking) {
        Node node = new Node(booking);
        if (head == null) {
            head = node;
        } else {
            Node current = head;
            while (current.next != null) {
                current = current.next;
            }
            current.next = node;
        }
        size++;
    }

    public Booking findById(String bookingId) {
        for (Node current = head; current != null; current = current.next) {
            if (current.booking.getBookingId().equalsIgnoreCase(bookingId)) {
                return current.booking;
            }
        }
        return null;
    }

    public boolean remove(String bookingId) {
        Node previous = null;
        Node current = head;
        while (current != null) {
            if (current.booking.getBookingId().equalsIgnoreCase(bookingId)) {
                if (previous == null) {
                    head = current.next;
                } else {
                    previous.next = current.next;
                }
                size--;
                return true;
            }
            previous = current;
            current = current.next;
        }
        return false;
    }

    public List<Booking> toList() {
        List<Booking> result = new ArrayList<>(size);
        for (Node current = head; current != null; current = current.next) {
            result.add(current.booking);
        }
        return result;
    }

    public int size() {
        return size;
    }
}
