package com.busreservation.structures;

import java.util.ArrayList;
import java.util.List;

public class WaitingQueue<T> {
    private Object[] elements = new Object[8];
    private int head;
    private int size;

    public void enqueue(T element) {
        if (size == elements.length) {
            Object[] expanded = new Object[elements.length * 2];
            for (int i = 0; i < size; i++) {
                expanded[i] = elements[(head + i) % elements.length];
            }
            elements = expanded;
            head = 0;
        }
        elements[(head + size) % elements.length] = element;
        size++;
    }

    public T dequeue() {
        if (size == 0) {
            return null;
        }
        T element = elementAt(head);
        elements[head] = null;
        head = (head + 1) % elements.length;
        size--;
        return element;
    }

    public List<T> toList() {
        List<T> result = new ArrayList<>(size);
        for (int i = 0; i < size; i++) {
            result.add(elementAt((head + i) % elements.length));
        }
        return result;
    }

    public int size() {
        return size;
    }

    private T elementAt(int index) {
        @SuppressWarnings("unchecked")
        T element = (T) elements[index];
        return element;
    }
}
