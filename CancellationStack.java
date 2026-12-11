package com.busreservation.structures;

public class CancellationStack<T> {
    private Object[] elements = new Object[8];
    private int size;

    public void push(T element) {
        if (size == elements.length) {
            Object[] expanded = new Object[elements.length * 2];
            System.arraycopy(elements, 0, expanded, 0, size);
            elements = expanded;
        }
        elements[size++] = element;
    }

    public T peek() {
        return size == 0 ? null : elementAt(size - 1);
    }

    public T pop() {
        if (size == 0) {
            return null;
        }
        T element = elementAt(--size);
        elements[size] = null;
        return element;
    }

    private T elementAt(int index) {
        @SuppressWarnings("unchecked")
        T element = (T) elements[index];
        return element;
    }
}
